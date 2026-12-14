import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => ({
    markSeq: 1,
    rows: [{ guestId: "g1", eventId: "evt_reception" }],
  }),
  markRsvpChangesSeen: async () => {},
}));

import { renderOrganiserPage, routeFetch, topBar } from "../test-support/organiser-page";
import { rangeTotal, revealWhere } from "../test-support/reveal";
import { eventPayload, guestList } from "../test-support/rsvp-guests";
import { resetViewCaches } from "../test-support/view-caches";

type Payload = { events: ReturnType<typeof eventPayload>[] };

const THREE: Payload = {
  events: [
    eventPayload("evt_ceremony", "Ceremony", guestList(900), 0),
    eventPayload("evt_reception", "Reception", guestList(300), 1),
    eventPayload("evt_brunch", "Farewell brunch", guestList(60), 2),
  ],
};

const TWELVE_NAMES = [
  "Welcome drinks",
  "Mehndi",
  "Haldi",
  "Sangeet",
  "Ceremony",
  "Cocktail hour",
  "Reception",
  "After party",
  "Day-two lunch",
  "Garden games",
  "Farewell brunch",
  "Airport transfers",
];
const TWELVE: Payload = {
  events: TWELVE_NAMES.map((name, i) => eventPayload(`evt_${i}`, name, guestList(12), i)),
};

const rowsOf = (payload: Payload, index = 0) =>
  payload.events[index]!.guests.length + payload.events[index]!.unresponded.length;

function renderPage(
  payload: Payload,
  opts: { canEdit?: boolean; rsvpEvent?: string; onRsvpEvent?: (id: string) => void } = {},
) {
  routeFetch(authFetch, { rsvps: payload });
  return renderOrganiserPage({
    module: "guests",
    sub: "rsvps",
    canEdit: opts.canEdit ?? true,
    rsvpEvent: opts.rsvpEvent,
    onRsvpEvent: opts.onRsvpEvent,
  });
}

const ROWS =
  'tbody > tr[data-row-key]:not([data-row-key$="/editor"]), ul[aria-label^="Replies"] > li[data-row-key]';

async function ready(rows: number) {
  await vi.waitFor(
    () => {
      expect(rangeTotal()).toBe(rows);
      expect(document.querySelectorAll(ROWS).length).toBeGreaterThan(2);
      expect(document.querySelector("[aria-busy=true]")).toBeNull();
    },
    { timeout: 5_000 },
  );
  await document.fonts.ready;
}

function frames(n = 2): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });
}

async function firstRows<T>(count: number, read: (row: HTMLElement) => T): Promise<T[]> {
  const seen = new Map<number, T>();
  window.scrollTo(0, 0);
  await frames();
  for (;;) {
    for (const row of document.querySelectorAll<HTMLElement>(ROWS)) {
      const index = Number(row.dataset.index);
      if (index < count && !seen.has(index)) seen.set(index, read(row));
    }
    const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    if (seen.size >= count || end) break;
    window.scrollBy(0, Math.floor(innerHeight / 2));
    await frames();
  }
  window.scrollTo(0, 0);
  await frames();
  expect(seen.size).toBe(count);
  return [...seen].toSorted(([a], [b]) => a - b).map(([, value]) => value);
}

const RECORD = '[data-reply][aria-label^="Record reply for "]';
async function recordButton(): Promise<HTMLElement> {
  const row = await revealWhere((r) => r.querySelector(RECORD) !== null, ROWS);
  return row.querySelector<HTMLElement>(RECORD)!;
}

const eventTabs = () => within(screen.getByRole("tablist", { name: "Events" })).getAllByRole("tab");
const eventTab = (name: string) =>
  within(screen.getByRole("tablist", { name: "Events" })).getByRole("tab", {
    name: new RegExp(`^${name},`),
  });
const strip = () => screen.getByRole("tablist", { name: "Events" });
const scroller = () => strip().parentElement!;
const eventPanel = () =>
  document.getElementById(strip().querySelector("[role=tab]")!.getAttribute("aria-controls")!)!;
const viewBar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;
const head = (name: string) =>
  [...document.querySelectorAll<HTMLTableCellElement>("thead th")].find((th) =>
    th.textContent?.trim().toLowerCase().startsWith(name.toLowerCase()),
  )!;
const surnames = (count: number) =>
  firstRows(count, (row) =>
    row.querySelector("td:first-child [data-name]")?.childNodes[2]?.textContent?.trim(),
  );

function probe(className: string, property: "color" | "backgroundColor"): string {
  const el = document.createElement("div");
  el.className = className;
  document.body.append(el);
  const value = getComputedStyle(el)[property];
  el.remove();
  return value;
}

function expectOnTop(el: Element, what: string) {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const found = hit
    ? `<${hit.tagName.toLowerCase()}> "${hit.textContent?.trim().slice(0, 40)}"`
    : "nothing";
  expect(
    hit !== null && el.contains(hit),
    `${what} at (${Math.round(r.left)}, ${Math.round(r.top)}, ${Math.round(r.width)}x${Math.round(r.height)}) in a ${innerWidth}x${innerHeight} window is covered by ${found}`,
  ).toBe(true);
}

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
});

afterEach(async () => {
  resetViewCaches();
  cleanup();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
  window.scrollTo(0, 0);
  await userEvent.unhover(document.body);
  await commands.emulateMedia({ forcedColors: "none" });
});

interface AXNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
}

interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function accessibilityTree(): Promise<AXNode[]> {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  return nodes;
}

describe("the RSVP page's event tabs", () => {
  it("sit in the module's view bar beside its sub-tabs, with ids that never meet the shell's", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));

    const views = screen.getByRole("tablist", { name: "Views" });
    const modulePanel = document.getElementById("subpanel-guests")!;
    const bar = screen.getByRole("region", { name: "Guests controls" });
    expect(modulePanel.getAttribute("aria-labelledby")).toBe("subtab-guests-rsvps");
    expect(bar.contains(strip())).toBe(true);
    expect(bar.contains(views)).toBe(true);
    expect(modulePanel.contains(strip())).toBe(false);
    expect(views.contains(strip())).toBe(false);
    for (const tab of within(views).getAllByRole("tab")) {
      expect(tab.getAttribute("aria-controls")).toBe("subpanel-guests");
    }
    expect(
      screen
        .getByRole("searchbox", { name: "Search Ceremony guests" })
        .getAttribute("aria-controls"),
    ).toBe(eventPanel().id);

    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const refs = [...document.querySelectorAll("[aria-controls], [aria-labelledby]")].flatMap(
      (el) =>
        `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-labelledby") ?? ""}`
          .split(/\s+/)
          .filter(Boolean),
    );
    expect(refs.filter((id) => document.getElementById(id) === null)).toEqual([]);
    for (const tab of eventTabs()) {
      expect(tab.id.startsWith("subtab-")).toBe(false);
      expect(tab.getAttribute("aria-controls")?.startsWith("subpanel-")).toBe(false);
    }

    expect(eventTabs().map((t) => t.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    expect(eventPanel().getAttribute("role")).toBe("tabpanel");
    expect(eventPanel().getAttribute("aria-labelledby")).toBe(eventTabs()[0]!.id);

    const nodes = await accessibilityTree();
    const tabNames = nodes
      .filter((node) => !node.ignored && node.role?.value === "tab")
      .map((node) => node.name?.value);
    expect(tabNames.slice(3)).toEqual([
      `Ceremony, ${rowsOf(THREE, 0)} guests`,
      `Reception, ${rowsOf(THREE, 1)} guests, changed since you last looked`,
      `Farewell brunch, ${rowsOf(THREE, 2)} guests`,
    ]);
    expect(nodes.filter((node) => !node.ignored && node.role?.value === "tablist")).toHaveLength(2);
  });

  it("moves focus with the arrows and chooses only on Enter or Space", async () => {
    await page.viewport(1280, 800);
    const chosen: string[] = [];
    renderPage(THREE, { onRsvpEvent: (id) => chosen.push(id) });
    await ready(rowsOf(THREE));
    const [ceremony, reception, brunch] = eventTabs();

    expect(eventTabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    ceremony!.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(reception);
    expect(ceremony!.getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(brunch);
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(ceremony);
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(brunch);
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(ceremony);
    expect(chosen).toEqual([]);
    expect(rangeTotal()).toBe(rowsOf(THREE, 0));

    await userEvent.keyboard("{ArrowRight}{Enter}");
    expect(reception!.getAttribute("aria-selected")).toBe("true");
    expect(chosen).toEqual(["evt_reception"]);
    expect(getComputedStyle(reception!).color).toBe(probe("text-gold-ink", "color"));
    expect(getComputedStyle(reception!).fontWeight).toBe("500");
    expect(getComputedStyle(ceremony!).color).toBe(probe("text-text-muted", "color"));
    expect(getComputedStyle(ceremony!).fontWeight).toBe("400");
    await vi.waitFor(() => expect(rangeTotal()).toBe(rowsOf(THREE, 1)));
    expect(eventPanel().getAttribute("aria-labelledby")).toBe(reception!.id);

    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard(" ");
    expect(brunch!.getAttribute("aria-selected")).toBe("true");
    expect(chosen).toEqual(["evt_reception", "evt_brunch"]);

    await userEvent.tab();
    expect(document.activeElement).toBe(
      within(viewBar()).getByRole("button", { name: "Download RSVPs CSV" }),
    );
    await userEvent.tab();
    expect(document.activeElement).toBe(
      within(viewBar()).getByRole("searchbox", { name: "Search Farewell brunch guests" }),
    );
  });

  it("scrolls a strip of many events sideways, by itself, without moving the page", async () => {
    await page.viewport(390, 844);
    renderPage(TWELVE, { rsvpEvent: "evt_10" });
    await ready(rowsOf(TWELVE, 10));

    const track = scroller();
    expect(track.scrollWidth).toBeGreaterThan(track.clientWidth);
    const main = document.querySelector("main")!.getBoundingClientRect();
    expect(track.getBoundingClientRect().right).toBeLessThanOrEqual(main.right);

    const inStrip = (tab: Element) => {
      const t = tab.getBoundingClientRect();
      const s = track.getBoundingClientRect();
      return t.left >= s.left - 0.5 && t.right <= s.right + 0.5;
    };
    expect(track.scrollLeft).toBeGreaterThan(0);
    expect(inStrip(eventTab("Farewell brunch"))).toBe(true);
    expect(window.scrollY).toBe(0);

    eventTab("Farewell brunch").focus({ preventScroll: true });
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(eventTab("Welcome drinks"));
    expect(inStrip(eventTab("Welcome drinks"))).toBe(true);
    await userEvent.keyboard("{End}");
    expect(inStrip(eventTab("Airport transfers"))).toBe(true);
    expect(window.scrollY).toBe(0);

    await page.screenshot({
      path: "__screenshots__/RsvpView.events.browser.test.tsx/strip-12-events-390.png",
    });
  });

  it("brings a tab mid-strip just into view, and leaves the strip alone for one in view", async () => {
    await page.viewport(600, 844);
    renderPage(TWELVE, { rsvpEvent: "evt_5" });
    await ready(rowsOf(TWELVE, 5));
    const track = scroller();
    const inner = () => {
      const r = track.getBoundingClientRect();
      return {
        left: r.left + track.clientLeft,
        right: r.left + track.clientLeft + track.clientWidth,
      };
    };
    const inStrip = (tab: Element) => {
      const t = tab.getBoundingClientRect();
      return t.left >= inner().left - 0.5 && t.right <= inner().right + 0.5;
    };

    const cocktails = eventTab("Cocktail hour");
    const gap = inner().right - cocktails.getBoundingClientRect().right;
    expect(gap).toBeGreaterThanOrEqual(3);
    expect(gap).toBeLessThanOrEqual(5);
    expect(track.scrollLeft).toBeLessThan(track.scrollWidth - track.clientWidth);

    const ceremony = eventTab("Ceremony");
    expect(inStrip(ceremony)).toBe(true);
    const before = track.scrollLeft;
    cocktails.focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(ceremony);
    expect(track.scrollLeft).toBe(before);

    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(document.activeElement).toBe(eventTab("Reception"));
    expect(inStrip(eventTab("Reception"))).toBe(true);
    await userEvent.keyboard("{ArrowRight}");
    expect(inStrip(eventTab("After party"))).toBe(true);

    window.scrollTo(0, 120);
    expect(window.scrollY).toBe(120);
    eventTab("After party").focus({ preventScroll: true });
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(eventTab("Welcome drinks"));
    expect(window.scrollY).toBe(120);
  });
});

describe("the RSVP table's sort heads", () => {
  it("sort by surname or household, both ways, and say so in aria-sort", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const collator = new Intl.Collator(undefined, { sensitivity: "base" });
    const sortedBy = (xs: (string | undefined)[], direction: 1 | -1) =>
      xs.every((x, i) => i === 0 || direction * collator.compare(xs[i - 1]!, x!) <= 0);

    expect((await surnames(40)).every(Boolean)).toBe(true);
    expect(sortedBy(await surnames(40), 1)).toBe(false);
    expect(head("Status").getAttribute("aria-sort")).toBe("ascending");
    expect(head("Guest").hasAttribute("aria-sort")).toBe(false);
    expect(head("Household").hasAttribute("aria-sort")).toBe(false);
    expect(head("Guest").querySelector("svg.lucide-chevrons-up-down")).not.toBeNull();
    const replied = async () =>
      firstRows(40, (row) =>
        row.querySelector("[aria-label^='Record reply for']") ? "no" : "yes",
      );
    const before = await replied();
    expect(before.indexOf("no") === -1 || before.lastIndexOf("yes") < before.indexOf("no")).toBe(
      true,
    );

    await userEvent.click(within(head("Status")).getByRole("button", { name: "Status" }));
    expect(head("Status").getAttribute("aria-sort")).toBe("descending");
    const turned = await replied();
    expect(turned[0]).toBe("no");
    expect(turned.indexOf("yes") === -1 || turned.lastIndexOf("no") < turned.indexOf("yes")).toBe(
      true,
    );

    const guestButton = within(head("Guest")).getByRole("button", { name: "Guest" });
    expect(getComputedStyle(guestButton).textTransform).toBe("uppercase");

    await userEvent.click(guestButton);
    expect(head("Guest").getAttribute("aria-sort")).toBe("ascending");
    expect(head("Status").hasAttribute("aria-sort")).toBe(false);
    expect(sortedBy(await surnames(40), 1)).toBe(true);
    expect(head("Guest").querySelector("svg.lucide-arrow-up")).not.toBeNull();
    expect(head("Household").querySelector("svg.lucide-chevrons-up-down")).not.toBeNull();

    await userEvent.click(guestButton);
    expect(head("Guest").getAttribute("aria-sort")).toBe("descending");
    expect(sortedBy(await surnames(40), -1)).toBe(true);
    expect(head("Guest").querySelector("svg.lucide-arrow-down")).not.toBeNull();

    const householdButton = within(head("Household")).getByRole("button", { name: "Household" });
    householdButton.focus();
    await userEvent.keyboard("{Enter}");
    expect(head("Household").getAttribute("aria-sort")).toBe("ascending");
    expect(head("Guest").hasAttribute("aria-sort")).toBe(false);
    const households = await firstRows(40, (row) =>
      row.querySelector("td:nth-child(2)")?.textContent?.trim(),
    );
    expect(sortedBy(households, 1)).toBe(true);

    await userEvent.click(eventTab("Reception"));
    await vi.waitFor(() => expect(rangeTotal()).toBe(rowsOf(THREE, 1)));
    expect(head("Household").getAttribute("aria-sort")).toBe("ascending");
  });
});

describe("the RSVP table's stuck head row", () => {
  it("shows rows on a laptop's first screen, before any scroll", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const firstRow = document.querySelector(ROWS)!.getBoundingClientRect();
    expect(firstRow.bottom).toBeLessThan(innerHeight);
  });

  it("holds the head row under the view bar while the page scrolls the rows under it", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    window.scrollTo(0, 6000);
    expect(window.scrollY).toBe(6000);
    const foot = viewBar().getBoundingClientRect().bottom;
    expect(viewBar().getBoundingClientRect().top).toBeCloseTo(
      topBar().getBoundingClientRect().bottom,
      0,
    );
    for (const name of ["Guest", "Household", "Status", "Dietary"]) {
      expect([name, Math.abs(head(name).getBoundingClientRect().top - foot) < 1]).toEqual([
        name,
        true,
      ]);
      expectOnTop(head(name), `the ${name} head`);
    }
    const box = document.querySelector("table")!.parentElement!;
    expect(getComputedStyle(box).overflowX).toBe("clip");
    expect(box.scrollWidth).toBe(box.clientWidth);
    expect(getComputedStyle(document.querySelector("tr[data-row-key] td")!).position).toBe(
      "static",
    );
  });

  it("draws stacked rows on a phone, with nothing to scroll sideways", async () => {
    await page.viewport(390, 844);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    expect(document.querySelector("table")).toBeNull();
    const list = screen.getByRole("list", { name: "Replies for Ceremony" });
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
    expect(within(viewBar()).getByRole("combobox", { name: "Sort guests" })).toBeTruthy();
    const replies = within(viewBar()).getByRole("radiogroup", { name: "Filter Ceremony by reply" });
    expect(within(replies).getAllByRole("radio")).toHaveLength(5);
  });

  for (const theme of ["light", "dark"] as const) {
    it(`is drawn scrolled and sorted, in the ${theme} theme at 1280px`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      renderPage(THREE);
      await ready(rowsOf(THREE));
      const dir = "__screenshots__/RsvpView.events.browser.test.tsx";
      await screenshotWindow(`${dir}/${theme}-1280-first-screen.png`);
      await userEvent.click(within(head("Guest")).getByRole("button", { name: "Guest" }));
      expect(head("Guest").getAttribute("aria-sort")).toBe("ascending");
      window.scrollTo(0, 4000);
      expect(viewBar().getBoundingClientRect().top).toBeCloseTo(
        topBar().getBoundingClientRect().bottom,
        0,
      );
      expect(head("Guest").getBoundingClientRect().top).toBeCloseTo(
        viewBar().getBoundingClientRect().bottom,
        0,
      );
      await screenshotWindow(`${dir}/${theme}-1280-scrolled.png`);
    });

    it(`is drawn scrolled, in the ${theme} theme at 390px`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(390, 844);
      renderPage(THREE);
      await ready(rowsOf(THREE));
      const dir = "__screenshots__/RsvpView.events.browser.test.tsx";
      await screenshotWindow(`${dir}/${theme}-390-first-screen.png`);
      window.scrollTo(0, 4000);
      expect(viewBar().getBoundingClientRect().top).toBeCloseTo(
        topBar().getBoundingClientRect().bottom,
        0,
      );
      await screenshotWindow(`${dir}/${theme}-390-scrolled.png`);
    });
  }
});

describe("the RSVP page on a phone", () => {
  const householdOf = (row: Element) =>
    row.querySelector("[data-name] + span")?.textContent?.trim() ?? "";

  async function ends(): Promise<[string, string]> {
    const at = (index: number) =>
      document.querySelector(`ul[aria-label^="Replies"] > li[data-index="${index}"]`);
    window.scrollTo(0, 0);
    await frames();
    const first = householdOf(at(0)!);
    const last = await vi.waitFor(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const row = at(rangeTotal() - 1);
      expect(row).not.toBeNull();
      return householdOf(row!);
    });
    window.scrollTo(0, 0);
    await frames();
    return [first, last];
  }

  it("sorts the stacked rows from the bar's select", async () => {
    await page.viewport(390, 844);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const select = within(viewBar()).getByRole<HTMLSelectElement>("combobox", {
      name: "Sort guests",
    });
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Replied first",
      "Not replied first",
      "Guest A–Z",
      "Guest Z–A",
      "Household A–Z",
      "Household Z–A",
    ]);
    expect(select.value).toBe("status:ascending");
    await userEvent.selectOptions(select, "household:descending");
    expect(rangeTotal()).toBe(rowsOf(THREE));
    await vi.waitFor(async () => {
      const [first, last] = await ends();
      expect(first.localeCompare(last)).toBeGreaterThan(0);
    });
    await userEvent.selectOptions(select, "household:ascending");
    await vi.waitFor(async () => {
      const [first, last] = await ends();
      expect(first.localeCompare(last)).toBeLessThan(0);
    });
  });

  it("records a reply in a block under the guest, dietary consent and all", async () => {
    await page.viewport(390, 844);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const record = await recordButton();
    const guest = record.getAttribute("aria-label")!.replace("Record reply for ", "");
    const row = record.closest("li")!;
    await userEvent.click(record);
    const presets = await vi.waitFor(() =>
      within(row).getByRole("group", { name: `Dietary requirements for ${guest}` }),
    );
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
    await userEvent.click(within(presets).getByText("Vegetarian"));
    expect(
      (within(presets).getByRole("checkbox", { name: /Vegetarian/ }) as HTMLInputElement).checked,
    ).toBe(true);
    const puts = () =>
      authFetch.mock.calls.filter(
        ([, init]) => (init as RequestInit | undefined)?.method === "PUT",
      );
    await userEvent.click(within(row).getByRole("button", { name: /Save reply/ }));
    expect((await within(row).findByRole("alert")).textContent).toMatch(
      /consented before storing dietary requirements/,
    );
    expect(puts()).toEqual([]);
    await userEvent.click(within(row).getByRole("checkbox", { name: /consent/i }));
    await userEvent.click(within(row).getByRole("button", { name: /Save reply/ }));
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    const [url, init] = puts()[0]!;
    expect(String(url)).toMatch(/\/guests\/[^/]+\/rsvps\/evt_ceremony$/);
    const body = JSON.parse(String((init as RequestInit).body)) as {
      dietaryPresets: string[];
      dietaryConsent: boolean;
    };
    expect(body.dietaryPresets).toEqual(["vegetarian"]);
    expect(body.dietaryConsent).toBe(true);
  });

  it("names the dietary group for the guest in the popover a wide panel draws", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const record = await recordButton();
    const guest = record.getAttribute("aria-label")!.replace("Record reply for ", "");
    await userEvent.click(record);
    const trigger = await vi.waitFor(() =>
      screen.getByRole("button", { name: /Add dietary requirements/ }),
    );
    await userEvent.click(trigger);
    await vi.waitFor(() =>
      expect(screen.getByRole("group", { name: `Dietary requirements for ${guest}` })).toBeTruthy(),
    );
  });
});

describe("the event tabs' and reply chips' focus ring", () => {
  function ringInside(el: Element, box: Element): boolean {
    const style = getComputedStyle(el);
    const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return (
      r.top - reach >= b.top - 0.5 &&
      r.bottom + reach <= b.bottom + 0.5 &&
      r.left - reach >= b.left - 0.5
    );
  }

  it("shows whole on an event tab and a reply chip reached from the keyboard", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const [ceremony, reception] = eventTabs();
    ceremony!.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(reception);
    expect(getComputedStyle(reception!).outlineStyle).toBe("solid");
    expect(parseFloat(getComputedStyle(reception!).outlineWidth)).toBeGreaterThanOrEqual(2);
    expect(ringInside(reception!, scroller())).toBe(true);

    const replies = within(viewBar()).getByRole("radiogroup", { name: /^Filter .* by reply$/ });
    within(viewBar()).getByRole("searchbox").focus();
    await userEvent.keyboard("{Tab}");
    const chip = document.activeElement!;
    expect(replies.contains(chip)).toBe(true);
    expect(chip.getAttribute("aria-checked")).toBe("true");
    expect(getComputedStyle(chip).outlineStyle).toBe("solid");
    expect(ringInside(chip, replies.parentElement!)).toBe(true);
  });
});

describe("the reply key", () => {
  it("opens from the keyboard on every mark a meta line can carry, and gives focus back", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const key = within(viewBar()).getByRole("button", { name: "What the reply icons mean" });
    expect(
      document.querySelectorAll("tbody [data-provenance] button, tbody button[data-tip]"),
    ).toHaveLength(0);
    key.focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });
    await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (const words of [
      "Changed by the guest since you last looked",
      "Host-entered",
      "Recorded by a host (phone/paper RSVP)",
      "Host-updated",
      "Household-entered",
      "linked musubi",
      "Sent from a signed-in linked musubi account",
    ]) {
      expect([words, dialog.textContent?.includes(words)]).toEqual([words, true]);
    }
    expect(dialog.textContent).not.toMatch(/\.\./);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(key));
  });

  it("draws a focus outline on its panel in a contrast theme", async () => {
    await page.viewport(1280, 800);
    await commands.emulateMedia({ forcedColors: "active" });
    renderPage(THREE);
    await ready(rowsOf(THREE));
    within(viewBar()).getByRole("button", { name: "What the reply icons mean" }).focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog));
    const style = getComputedStyle(dialog);
    expect(style.outlineStyle).toBe("solid");
    expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
  });

  it("grows from its top right corner, under the key's right edge", async () => {
    await page.viewport(1280, 800);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const key = within(viewBar()).getByRole("button", { name: "What the reply icons mean" });
    await userEvent.click(key);
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });

    expect(getComputedStyle(dialog).animationName).toBe("menu-pop-in");
    expect(getComputedStyle(dialog).transformOrigin).toBe(`${dialog.offsetWidth}px 0px`);
    await Promise.all(dialog.getAnimations().map((a) => a.finished));
    const at = dialog.getBoundingClientRect();
    const from = key.getBoundingClientRect();
    expect(at.right).toBeCloseTo(from.right, 0);
    expect(at.top - from.bottom).toBeCloseTo(4, 0);
  });

  it("sits in the phone's search row at the search box's height", async () => {
    await page.viewport(390, 844);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const key = within(viewBar()).getByRole("button", { name: "What the reply icons mean" });
    const search = within(viewBar()).getByRole("searchbox");
    expect(
      Math.abs(key.getBoundingClientRect().height - search.getBoundingClientRect().height),
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(key.getBoundingClientRect().top - search.getBoundingClientRect().top),
    ).toBeLessThanOrEqual(0.5);
  });
});

function paint(color: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data.slice(0, 3).join(",");
}

const rootToken = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

describe("the RSVP bar's one pill language", () => {
  it("draws every pill in the bar, the download among them, at 28px", async () => {
    await page.viewport(1280, 900);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const bar = within(viewBar());
    const heights = {
      search: bar.getByRole("searchbox").getBoundingClientRect().height,
      events: strip().getBoundingClientRect().height,
      replies: bar.getByRole("radiogroup").getBoundingClientRect().height,
      key: bar.getByRole("button", { name: "What the reply icons mean" }).getBoundingClientRect()
        .height,
      download: bar.getByRole("button", { name: "Download RSVPs CSV" }).getBoundingClientRect()
        .height,
    };
    expect(heights).toEqual({ search: 28, events: 28, replies: 28, key: 28, download: 28 });
  });

  it("ends the first row with the download, its word beside its icon", async () => {
    await page.viewport(1280, 900);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const download = within(viewBar()).getByRole("button", { name: "Download RSVPs CSV" });
    const box = download.getBoundingClientRect();
    expect(Math.abs(box.top - strip().getBoundingClientRect().top)).toBeLessThanOrEqual(0.5);
    expect(box.right).toBeGreaterThan(strip().getBoundingClientRect().right);
    expect(download.textContent).toBe("Download RSVPs CSV");
    expect(box.width).toBeGreaterThan(28);
    expect(download.querySelector("svg")!.getBoundingClientRect().width).toBe(14);
    expect(getComputedStyle(download).color).toBe(probe("text-gold-ink", "color"));
  });

  it("rests the search box on the track's look, led by a magnifier, its edge strong under the pointer and on focus", async () => {
    await page.viewport(1280, 900);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const search = within(viewBar()).getByRole("searchbox");
    const rest = getComputedStyle(search);
    expect(paint(rest.borderTopColor)).toBe(paint(rootToken("--border")));
    expect(paint(rest.backgroundColor)).toBe(paint(getComputedStyle(strip()).backgroundColor));
    const glyph = search.parentElement!.querySelector("svg[data-filter-glyph]")!;
    expect(glyph).toBeTruthy();
    expect(glyph.getBoundingClientRect().left).toBeLessThan(
      search.getBoundingClientRect().left + 16,
    );
    expect(paint(getComputedStyle(glyph).color)).toBe(paint(rootToken("--text-muted")));
    await userEvent.hover(search);
    expect(paint(getComputedStyle(search).borderTopColor)).toBe(
      paint(rootToken("--border-strong")),
    );
    await userEvent.unhover(search);
    search.focus();
    expect(paint(getComputedStyle(search).borderTopColor)).toBe(
      paint(rootToken("--border-strong")),
    );
  });

  it("rests the phone's sort select on the track's look, its edge strong under the pointer and on focus", async () => {
    await page.viewport(390, 844);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const sort = within(viewBar()).getByRole("combobox", { name: "Sort guests" });
    const search = within(viewBar()).getByRole("searchbox");
    expect(sort.getBoundingClientRect().height).toBe(28);
    expect(sort.getBoundingClientRect().width).toBeLessThanOrEqual(136);
    expect(paint(getComputedStyle(sort).borderTopColor)).toBe(paint(rootToken("--border")));
    expect(paint(getComputedStyle(sort).backgroundColor)).toBe(
      paint(getComputedStyle(search).backgroundColor),
    );
    await userEvent.hover(sort);
    expect(paint(getComputedStyle(sort).borderTopColor)).toBe(paint(rootToken("--border-strong")));
    await userEvent.unhover(sort);
    sort.focus();
    expect(paint(getComputedStyle(sort).borderTopColor)).toBe(paint(rootToken("--border-strong")));
  });

  it("draws the reply key as the bar's icon button: lifted under the pointer, raised while open", async () => {
    await page.viewport(1280, 900);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const bar = within(viewBar());
    const key = bar.getByRole("button", { name: "What the reply icons mean" });
    const search = bar.getByRole("searchbox");
    const look = (button: Element) => {
      const style = getComputedStyle(button);
      return [style.backgroundColor, style.borderTopColor, style.color].map(paint);
    };
    const ground = document.createElement("div");
    ground.style.backgroundColor = "color-mix(in oklab, var(--surface) 60%, transparent)";
    document.body.append(ground);
    const lifted = getComputedStyle(ground).backgroundColor;
    ground.remove();
    expect(key.getBoundingClientRect().width).toBe(28);
    expect(paint(getComputedStyle(key).borderTopColor)).toBe(paint(rootToken("--border")));
    expect(paint(getComputedStyle(key).backgroundColor)).toBe(
      paint(getComputedStyle(search).backgroundColor),
    );
    await userEvent.hover(key);
    expect(look(key)).toEqual([lifted, rootToken("--gold"), rootToken("--text")].map(paint));
    await userEvent.click(key);
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });
    expect(look(key)).toEqual(
      [rootToken("--surface-raised"), rootToken("--border"), rootToken("--text")].map(paint),
    );
    expect(dialog.textContent).toContain("Host-entered — Recorded by a host");
    const panel = getComputedStyle(dialog);
    expect(paint(panel.backgroundColor)).toBe(paint(rootToken("--surface-raised")));
    expect(panel.borderTopLeftRadius).toBe("10px");
    expect(panel.boxShadow).toMatch(/inset/);
    expect(panel.boxShadow).toMatch(/12px 32px -8px/);
    await userEvent.keyboard("{Escape}");
  });
});

describe("the RSVPs page's own lines", () => {
  it("draws no decorative intro, and names the view to a screen reader by a hidden heading", async () => {
    await page.viewport(1280, 900);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    expect(screen.queryByText("Replies at a glance")).toBeNull();
    const heading = screen.getByRole("heading", { level: 2, name: "RSVPs" });
    const box = heading.getBoundingClientRect();
    expect(box.width <= 1 && box.height <= 1).toBe(true);
    const seen = [...document.querySelectorAll("body *")].filter((el) => {
      const own = [...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() === "RSVPs",
      );
      const rect = el.getBoundingClientRect();
      return own && el.checkVisibility() && rect.width > 1 && rect.height > 1;
    });
    expect(seen.every((el) => viewBar().contains(el))).toBe(true);
  });

  it("keeps the download in the bar's search row on a phone, a circle named by its hidden word", async () => {
    await page.viewport(390, 844);
    renderPage(THREE);
    await ready(rowsOf(THREE));
    const download = within(viewBar()).getByRole("button", { name: "Download RSVPs CSV" });
    const search = within(viewBar()).getByRole("searchbox");
    expect(download.getBoundingClientRect().height).toBe(28);
    expect(download.getBoundingClientRect().width).toBe(28);
    expect(download.getAttribute("data-tip")).toBe("Download RSVPs CSV");
    const key = within(viewBar()).getByRole("button", { name: "What the reply icons mean" });
    for (const property of ["borderTopColor", "backgroundColor", "color"] as const) {
      expect(getComputedStyle(download)[property]).toBe(getComputedStyle(key)[property]);
    }
    expect(
      Math.abs(download.getBoundingClientRect().top - search.getBoundingClientRect().top),
    ).toBeLessThanOrEqual(0.5);
  });
});

async function screenshotWindow(path: string) {
  const frame = document.createElement("div");
  frame.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(frame);
  await page.screenshot({ path, element: frame });
  frame.remove();
}

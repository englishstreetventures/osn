import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import SeatingView from "../../src/components/SeatingView";
import { __resetEventsCache, setCachedEvents } from "../../src/lib/events-store";
import type { SeatingChart } from "../../src/lib/seating-api";

const ARTIFACTS = "../../.vitest/attachments/seating";

function chart(): SeatingChart {
  const guest = (
    id: string,
    firstName: string,
    familyName: string,
    over: Partial<SeatingChart["guests"][number]> = {},
  ) => ({
    id,
    firstName,
    lastName: familyName,
    rsvp: "attending" as const,
    withdrawn: false,
    tableId: null,
    seat: null,
    householdId: null,
    ...over,
  });
  return {
    event: { id: "e_rec", name: "Reception" },
    plans: [
      {
        id: "p1",
        name: "Plan 1",
        selected: true,
        room: { ratio: "3:2", widthCm: null, lengthCm: null },
      },
      {
        id: "p2",
        name: "Garden layout",
        selected: false,
        room: { ratio: "3:2", widthCm: null, lengthCm: null },
      },
    ],
    planId: "p1",
    tables: [
      {
        id: "t1",
        name: "Table 1",
        capacity: 8,
        sortOrder: 0,
        kind: "round",
        xCm: null,
        yCm: null,
        rotation: 0,
        seatsA: null,
      },
      {
        id: "t2",
        name: "Table 2",
        capacity: 8,
        sortOrder: 1,
        kind: "round",
        xCm: null,
        yCm: null,
        rotation: 0,
        seatsA: null,
      },
    ],
    guests: [
      guest("g_ada", "Ada", "Alpha"),
      guest("g_bo", "Bo", "Alpha", { rsvp: "declined", tableId: "t1", seat: 0 }),
      guest("g_cy", "Cy", "Charlie", { rsvp: "maybe" }),
      guest("g_dot", "Dot", "Delta", { rsvp: null, tableId: "t1", seat: 1 }),
      guest("g_eve", "Eve", "Echo", { tableId: "t2", seat: 0 }),
    ],
    features: [],
    households: [],
  };
}

const writes: Array<{ method: string; url: string; body: unknown }> = [];

beforeEach(() => {
  __resetEventsCache();
  writes.length = 0;
  setCachedEvents("wed_1", [
    {
      id: "e_rec",
      name: "Reception",
      slug: "reception",
      sortOrder: 0,
      startAt: "2027-03-01T18:00",
      endAt: "",
      timezone: "UTC",
      address: null,
      description: "",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      imageUrl: null,
      imageCrop: null,
    },
  ]);
  const state = chart();
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method === "GET") {
      const planId = url.endsWith("?plan=p2") ? "p2" : "p1";
      return new Response(JSON.stringify({ ...state, planId }), { status: 200 });
    }
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    writes.push({ method, url, body });
    const guestId = /\/guests\/([^/]+)$/.exec(url)?.[1];
    return new Response(JSON.stringify({ guestId, tableId: body?.tableId ?? null }), {
      status: 200,
    });
  });
});

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ media: null, colorScheme: "no-preference" });
});

async function renderChart() {
  render(() => (
    <div class="bg-bg text-text @container/panel min-h-screen p-6">
      <SeatingView weddingId="wed_1" weddingSlug="ada-and-bo" canEdit={true} canManage={true} />
    </div>
  ));
  await screen.findByRole("region", { name: "Table 2" });
}

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
};

async function mouse(
  type: "mouseMoved" | "mousePressed" | "mouseReleased",
  at: { x: number; y: number },
) {
  await cdp().send("Input.dispatchMouseEvent", {
    type,
    x: at.x,
    y: at.y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: type === "mouseMoved" ? 0 : 1,
  });
}

async function touch(type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) {
  await cdp().send("Input.dispatchTouchEvent", {
    type,
    touchPoints: at ? [{ x: at.x, y: at.y }] : [],
  });
}

const aFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const UI_SDK_PRESS_HOLD_MS = 200;
// WARNING: UI SDK reads a press shorter than its 200 ms hold as a click, so a shorter wait leaves the menu open on the release away.
const holdPastUiSdkPressHold = () =>
  new Promise((resolve) => setTimeout(resolve, UI_SDK_PRESS_HOLD_MS + 50));

describe("SeatingView in Chromium", () => {
  it("seats a guest dragged onto a table, painting the row above the cards it crosses", async () => {
    await page.viewport(1280, 900);
    await commands.emulateMedia({ colorScheme: "dark" });
    await renderChart();
    await page.screenshot({ path: `${ARTIFACTS}/chart-desktop-dark.png` });

    const row = screen.getByText("Ada Alpha").closest("li")!;
    const handle = row.querySelector("[data-drag-handle]")!;
    const target = screen.getByRole("region", { name: "Table 2" });
    const from = centre(handle);
    const to = centre(target);

    await mouse("mouseMoved", from);
    await mouse("mousePressed", from);
    await mouse("mouseMoved", { x: from.x + 10, y: from.y + 10 });
    await mouse("mouseMoved", to);
    await waitFor(() => expect(target.getAttribute("data-over")).toBe("true"));
    expect(row.contains(document.elementFromPoint(to.x, to.y))).toBe(true);
    await mouse("mouseReleased", to);
    const guestSettles = document
      .getAnimations()
      .filter(
        (a) =>
          a instanceof CSSTransition &&
          a.transitionProperty === "transform" &&
          a.effect instanceof KeyframeEffect &&
          a.effect.target?.querySelector("[data-drag-handle]"),
      );
    expect(guestSettles).toEqual([]);

    await waitFor(() => expect(within(target).getByText("Ada Alpha")).toBeTruthy());
    expect(writes).toEqual([
      {
        method: "PUT",
        url: "https://api.test/api/organiser/weddings/wed_1/seating/plans/p1/guests/g_ada",
        body: { tableId: "t2" },
      },
    ]);
    await screen.findByText("Seated Ada Alpha at Table 2.");
  });

  it("drags the same guest again after a move to an earlier table, and after the menu unseats one", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    const rowOf = (name: string) =>
      screen
        .getAllByText(name)
        .find((el) => el.closest("body > [data-print-sheet]") === null)!
        .closest("li")!;
    const drag = async (name: string, tableName: string) => {
      const handle = rowOf(name).querySelector("[data-drag-handle]")!;
      const target = screen.getByRole("region", { name: tableName });
      const from = centre(handle);
      const to = centre(target);
      await mouse("mouseMoved", from);
      await mouse("mousePressed", from);
      await mouse("mouseMoved", { x: from.x + 10, y: from.y + 10 });
      await mouse("mouseMoved", to);
      await mouse("mouseReleased", to);
      await waitFor(() => expect(within(target).getByText(name)).toBeTruthy());
    };
    await drag("Eve Echo", "Table 1");
    await drag("Eve Echo", "Table 2");
    const trigger = screen.getByRole("button", { name: "Move Bo Alpha" });
    trigger.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
    );
    const notSeated = await screen.findByRole("menuitemradio", { name: "Not seated" });
    notSeated.click();
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Not seated" })).getByText("Bo Alpha"),
      ).toBeTruthy(),
    );
    await drag("Bo Alpha", "Table 2");
    const base = "https://api.test/api/organiser/weddings/wed_1/seating/plans/p1/guests";
    expect(writes).toEqual([
      { method: "PUT", url: `${base}/g_eve`, body: { tableId: "t1" } },
      { method: "PUT", url: `${base}/g_eve`, body: { tableId: "t2" } },
      { method: "PUT", url: `${base}/g_bo`, body: { tableId: null } },
      { method: "PUT", url: `${base}/g_bo`, body: { tableId: "t2" } },
    ]);
  });

  it("lays out for a phone in the light ramp", async () => {
    await page.viewport(390, 844);
    await commands.emulateMedia({ colorScheme: "light" });
    await renderChart();
    const pool = screen.getByRole("region", { name: "Not seated" }).getBoundingClientRect();
    const first = screen.getByRole("region", { name: "Table 1" }).getBoundingClientRect();
    expect(first.top).toBeGreaterThanOrEqual(pool.bottom);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await page.screenshot({ path: `${ARTIFACTS}/chart-phone-light.png` });
  });

  it("keeps a long name readable beside a three-figure seat and the withdrawn chip on a phone, with no sideways scroll", async () => {
    await page.viewport(390, 844);
    const served = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      const res = await served(url, init);
      if ((init.method ?? "GET") !== "GET") return res;
      const body = (await res.json()) as SeatingChart;
      return new Response(
        JSON.stringify({
          ...body,
          tables: body.tables.map((t) => (t.id === "t1" ? { ...t, capacity: 100 } : t)),
          guests: [
            ...body.guests,
            {
              id: "g_long",
              firstName: "Bartholomewmaximilianalexandercharleston",
              lastName: "",
              rsvp: "attending",
              withdrawn: true,
              tableId: "t1",
              seat: 99,
            },
          ],
        }),
        { status: 200 },
      );
    });
    await renderChart();
    const label = await screen.findByText("Seat 100");
    const row = label.closest("li")!;
    const name = within(row).getByText("Bartholomewmaximilianalexandercharleston");
    expect(name.getBoundingClientRect().width).toBeGreaterThanOrEqual(128);
    expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(390);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await page.screenshot({ path: `${ARTIFACTS}/chart-phone-long-row.png` });
  });

  it("offers a plan not in use for use or deletion, on a phone, without a horizontal scroll", async () => {
    await page.viewport(390, 844);
    await commands.emulateMedia({ colorScheme: "dark" });
    await renderChart();
    const picker = screen.getByLabelText("Plan") as HTMLSelectElement;
    picker.value = "p2";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    await screen.findByRole("button", { name: "Use this plan" });
    screen.getByRole("button", { name: "Delete plan" });
    screen.getByText("This plan is not in use. The venue file prints Plan 1.");
    expect(picker.selectedOptions[0]?.textContent).toBe("Garden layout");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await page.screenshot({ path: `${ARTIFACTS}/plan-not-in-use-phone-dark.png` });
  });

  it("keeps the focus on a plan button pressed from the keyboard, while its write runs and after it fails", async () => {
    await page.viewport(1280, 900);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const served = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST" && url.endsWith("/plans")) {
        await held;
        return new Response(JSON.stringify({ error: "Internal error" }), { status: 500 });
      }
      return served(url, init);
    });
    await renderChart();
    const duplicate = screen.getByRole("button", { name: "Duplicate" });
    duplicate.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(duplicate.matches(":disabled, [aria-disabled='true']")).toBe(true));
    expect(document.activeElement).toBe(duplicate);
    await userEvent.keyboard("{Enter}");
    release();
    await screen.findByText("Could not copy that plan.");
    expect(duplicate.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(duplicate);
    const copies = authFetch.mock.calls.filter(
      ([url, init]) =>
        (init as RequestInit | undefined)?.method === "POST" && String(url).endsWith("/plans"),
    );
    expect(copies).toHaveLength(1);
  });

  it("seats a guest from the keyboard, and Escape hands focus back to the row", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    const trigger = screen.getByRole("button", { name: "Seat Ada Alpha" });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("menuitemradio", { name: /^Table 2/ });
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Not seated"));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Seat Ada Alpha");

    await userEvent.keyboard("{ArrowDown}");
    const item = await screen.findByRole("menuitemradio", { name: /^Table 2/ });
    for (let step = 0; step < 4 && document.activeElement !== item; step++) {
      await userEvent.keyboard("{ArrowDown}");
    }
    expect(document.activeElement).toBe(item);
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Table 2" })).getByText("Ada Alpha"),
      ).toBeTruthy(),
    );
    expect(writes).toEqual([
      {
        method: "PUT",
        url: "https://api.test/api/organiser/weddings/wed_1/seating/plans/p1/guests/g_ada",
        body: { tableId: "t2" },
      },
    ]);
  });

  it("opens a guest's menu on the up arrow at its last item", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    screen.getByRole("button", { name: "Seat Cy Charlie" }).focus();
    await userEvent.keyboard("{ArrowUp}");
    await screen.findByRole("menu");
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Table 2/));
  });

  it("moves by the arrows, Home and End past a full table, and opens on its last open table", async () => {
    await page.viewport(1280, 900);
    const served = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if ((init.method ?? "GET") !== "GET") return served(url, init);
      const full = chart();
      full.tables = [
        {
          id: "t1",
          name: "Table 1",
          capacity: 2,
          sortOrder: 0,
          kind: "round",
          xCm: null,
          yCm: null,
          rotation: 0,
          seatsA: null,
        },
        {
          id: "t2",
          name: "Table 2",
          capacity: 8,
          sortOrder: 1,
          kind: "round",
          xCm: null,
          yCm: null,
          rotation: 0,
          seatsA: null,
        },
        {
          id: "t3",
          name: "Table 3",
          capacity: 1,
          sortOrder: 2,
          kind: "round",
          xCm: null,
          yCm: null,
          rotation: 0,
          seatsA: null,
        },
      ];
      full.guests = full.guests.map((g) => (g.id === "g_cy" ? { ...g, tableId: "t3" } : g));
      return new Response(JSON.stringify(full), { status: 200 });
    });
    await renderChart();
    const trigger = screen.getByRole("button", { name: "Seat Ada Alpha" });
    trigger.focus();
    await userEvent.keyboard("{ArrowUp}");
    const menu = await screen.findByRole("menu");
    const row = (name: RegExp) => within(menu).getByRole("menuitemradio", { name });
    expect(row(/^Table 1/).getAttribute("aria-disabled")).toBe("true");
    expect(row(/^Table 3/).getAttribute("aria-disabled")).toBe("true");
    const lands = async (name: RegExp) =>
      waitFor(() => expect(document.activeElement).toBe(row(name)));
    const press = async (key: string, name: RegExp) => {
      await userEvent.keyboard(key);
      await lands(name);
    };
    await lands(/^Table 2/);
    await press("{ArrowDown}", /^Not seated$/);
    await press("{ArrowDown}", /^Table 2/);
    await press("{ArrowUp}", /^Not seated$/);
    await press("{ArrowUp}", /^Table 2/);
    await press("{Home}", /^Not seated$/);
    await press("{End}", /^Table 2/);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Seat Ada Alpha");
    expect(writes).toEqual([]);
  });

  it("moves to the row whose first letter is typed", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    screen.getByRole("button", { name: "Seat Ada Alpha" }).focus();
    await userEvent.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    const row = (name: RegExp) => within(menu).getByRole("menuitemradio", { name });
    await waitFor(() => expect(document.activeElement).toBe(row(/^Not seated$/)));
    await userEvent.keyboard("t");
    await waitFor(() => expect(document.activeElement).toBe(row(/^Table 1/)));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Seat Ada Alpha");
  });

  it("opens a guest's menu on a real press and on a tap, and not on a touch that scrolls", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    const ada = centre(screen.getByRole("button", { name: "Seat Ada Alpha" }));
    await mouse("mouseMoved", ada);
    await mouse("mousePressed", ada);
    await mouse("mouseReleased", ada);
    await screen.findByRole("menu");
    await aFrame();
    await aFrame();
    expect(screen.queryByRole("menu")).not.toBeNull();
    await page.screenshot({ path: `${ARTIFACTS}/menu-open.png` });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await mouse("mousePressed", ada);
    await mouse("mouseReleased", ada);
    await screen.findByRole("menu");
    await aFrame();
    await aFrame();
    expect(screen.queryByRole("menu")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const cy = centre(await waitFor(() => screen.getByRole("button", { name: "Seat Cy Charlie" })));
    await touch("touchStart", cy);
    await touch("touchEnd");
    await screen.findByRole("menu");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const dot = await waitFor(() => screen.getByRole("button", { name: "Move Dot Delta" }));
    const from = centre(dot);
    await touch("touchStart", from);
    await touch("touchMove", { x: from.x, y: from.y + 20 });
    await touch("touchMove", { x: from.x, y: from.y + 40 });
    await touch("touchEnd");
    await aFrame();
    await aFrame();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it.each([
    { way: "a mouse press", lands: null },
    { way: "a tap", lands: null },
    { way: "{Enter}", lands: /^Not seated$/ },
    { way: "[Space]", lands: /^Not seated$/ },
    { way: "{ArrowDown}", lands: /^Not seated$/ },
    { way: "{ArrowUp}", lands: /^Table 2/ },
  ])(
    "hands $way on a guest's first button to the menu it mounts, which opens and opens again from Enter",
    async ({ way, lands }) => {
      await page.viewport(1280, 900);
      await renderChart();
      const first = screen.getByRole("button", { name: "Seat Ada Alpha" });
      expect(first.hasAttribute("data-closed")).toBe(false);
      const at = centre(first);
      if (way === "a mouse press") {
        await mouse("mouseMoved", at);
        await mouse("mousePressed", at);
        await mouse("mouseReleased", at);
      } else if (way === "a tap") {
        await touch("touchStart", at);
        await touch("touchEnd");
      } else {
        first.focus();
        await userEvent.keyboard(way);
      }
      const menu = await screen.findByRole("menu");
      const trigger = screen.getByRole("button", { name: "Seat Ada Alpha" });
      expect(trigger).not.toBe(first);
      expect(trigger.getAttribute("aria-controls")).toBe(menu.id);
      const focusTarget = lands ? within(menu).getByRole("menuitemradio", { name: lands }) : menu;
      await waitFor(() =>
        expect(
          lands ? document.activeElement === focusTarget : menu.contains(document.activeElement),
          `focus on ${document.activeElement?.textContent ?? "nothing"}`,
        ).toBe(true),
      );
      await aFrame();
      await aFrame();
      expect(menu.isConnected).toBe(true);
      expect(trigger.hasAttribute("data-open")).toBe(true);

      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(document.activeElement).toBe(trigger);
      await userEvent.keyboard("{Enter}");
      const again = await screen.findByRole("menu");
      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(again).getByRole("menuitemradio", { name: /^Not seated$/ }),
        ),
      );
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(writes).toEqual([]);
    },
  );

  it("shuts a guest's menu on a press on their first button released away from it, then opens it from Enter but not from a press dragged onto that button", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    const at = centre(screen.getByRole("button", { name: "Seat Ada Alpha" }));
    await mouse("mouseMoved", at);
    await mouse("mousePressed", at);
    await screen.findByRole("menu");
    await holdPastUiSdkPressHold();
    const away = { x: 4, y: 4 };
    expect(document.elementFromPoint(away.x, away.y)?.closest("button, [role=menu]")).toBeNull();
    await mouse("mouseMoved", away);
    await mouse("mouseReleased", away);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await aFrame();
    await aFrame();
    expect(screen.queryByRole("menu")).toBeNull();

    const trigger = screen.getByRole("button", { name: "Seat Ada Alpha" });
    expect(document.activeElement).toBe(trigger);
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("menu");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await mouse("mouseMoved", away);
    await mouse("mousePressed", away);
    await mouse("mouseMoved", centre(trigger));
    await mouse("mouseReleased", centre(trigger));
    await aFrame();
    await aFrame();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(writes).toEqual([]);
  });

  it("says under the download what the file holds, at phone and desktop width", async () => {
    const measure = async (width: number) => {
      await page.viewport(width, 900);
      await renderChart();
      const box = (el: HTMLElement) => el.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(screen.getByText("The file includes meals and dietary needs."));
      const boxes = {
        line: words.getBoundingClientRect(),
        download: box(screen.getByRole("button", { name: "Download seating CSV" })),
        print: box(screen.getByRole("button", { name: "Print" })),
        event: box(screen.getByLabelText("Event")),
      };
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const gap = boxes.line.top - boxes.download.bottom;
      expect(gap).toBeGreaterThanOrEqual(8);
      expect(gap).toBeLessThan(14);
      await page.screenshot({ path: `${ARTIFACTS}/download-line-${width}.png` });
      cleanup();
      return boxes;
    };
    const phone = await measure(390);
    expect(phone.line.left).toBeCloseTo(phone.print.left, 0);
    const desktop = await measure(1280);
    expect(desktop.line.right).toBeCloseTo(desktop.download.right, 0);
    expect(desktop.event.bottom).toBeCloseTo(desktop.download.bottom, 0);
  });

  it("prints the chart and nothing of the page around it", async () => {
    await page.viewport(1280, 900);
    await renderChart();
    expect(document.querySelector("body > [data-print-sheet]")).toBeNull();
    window.dispatchEvent(new Event("beforeprint"));
    expect(document.querySelector("body > [data-print-sheet]")).not.toBeNull();
    await commands.emulateMedia({ media: "print" });

    const sheet = document.querySelector("body > [data-print-sheet]") as HTMLElement;
    expect(getComputedStyle(sheet).display).toBe("block");
    for (const child of document.body.children) {
      if (child === sheet || child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
      expect({ tag: child.tagName, display: getComputedStyle(child).display }).toEqual({
        tag: child.tagName,
        display: "none",
      });
    }
    expect(sheet.textContent).toContain("Reception");
    expect(sheet.textContent).toContain("Table 1");
    expect(sheet.textContent).toContain("Seat 1 · Bo Alpha (declined)");
    for (const list of sheet.querySelectorAll("ol")) {
      expect(getComputedStyle(list).listStyleType).toBe("none");
    }
    expect(sheet.textContent).toContain("Eve Echo");
    expect(getComputedStyle(sheet).color).toBe("rgb(0, 0, 0)");
    await page.screenshot({ path: `${ARTIFACTS}/print.png` });
    window.dispatchEvent(new Event("afterprint"));
    expect(document.querySelector("body > [data-print-sheet]")).toBeNull();
  });
});

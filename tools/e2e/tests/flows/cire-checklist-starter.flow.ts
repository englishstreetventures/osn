import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page, Request } from "@playwright/test";

import {
  ARTIFACT_DIR,
  CIRE_ORGANISER,
  CLOCK_T0_ISO,
  DB_FILES,
  ORIGINS,
  REALTIME_KEEPALIVE,
  SCREENSHOT_DIR,
} from "../../src/config";
import {
  closeTask,
  openTask,
  showTask,
  taskDueDate,
  taskRow,
  timesListed,
} from "../support/cire-checklist";
import { buyGold, refundGold } from "../support/cire-upgrade";
import {
  expect,
  onSuiteClock,
  queryOne,
  signInToCireHost,
  suiteNow,
  test,
  writeRow,
} from "../support/fixtures";
import {
  logApiCalls,
  readsAfterDraw,
  readsBeforeDraw,
  type ViewContent,
  visit,
  type VisitLog,
} from "../support/request-log";

const { weddingId, weddingMonth, firstItem } = CIRE_ORGANISER.checklist;

const STORED_MONTH = {
  month: weddingMonth.slice(5),
  year: weddingMonth.slice(0, 4),
  words: new Intl.DateTimeFormat("en-AU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.parse(`${weddingMonth}-01`)),
};

const MOVED = { month: "November", year: "2027", stored: "2027-11", dueAt: "2026-11-01" } as const;

const monthCount = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

const ADDED_EVENT = {
  name: "Garden Ceremony",
  monthsAhead: monthCount(MOVED.stored) - monthCount(CLOCK_T0_ISO),
  day: "Saturday 20 November 2027",
  time: "15:00",
  dueAt: "2026-11-20",
} as const;

const UNDO_WINDOW_MS = 5_000;

const REPLIES_REFRESH_MS = 60_000;

const DELETED = {
  takenBack: "draft-guest-list",
  runOut: "book-venues",
  leftWith: "book-key-suppliers",
} as const;

const monthFromClock = (ahead: number): string =>
  new Date(Date.UTC(Number(CLOCK_T0_ISO.slice(0, 4)), Number(CLOCK_T0_ISO.slice(5, 7)) - 1 + ahead))
    .toISOString()
    .slice(0, 7);

const LATE = {
  weddingId: "wed_e2e_late",
  name: "Late Wedding",
  month: monthFromClock(5),
  laterMonth: monthFromClock(8),
  passed: [
    "Agree on an overall budget",
    "Draft a first guest list",
    "Visit and book your venues",
    "Book the suppliers you most want",
    "Send save-the-dates",
    "Look into travel and places to stay for guests coming from afar",
    "Plan what you will wear",
    "Book the remaining suppliers",
    "Design your invitations",
  ],
  picked: { key: "book-venues", title: "Visit and book your venues" },
  ahead: { key: "send-invitations", title: "Send your invitations" },
} as const;

const daysBefore = (day: string, days: number): string =>
  new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

const CLAIM_ARRIVAL = "/?name=Amara%20%26%20Sam";

const CREATE_WEDDING = `${ORIGINS.cireApi}/api/organiser/weddings`;

const SHARED_EXPORT_ALLOWANCE =
  /^\/api\/organiser\/weddings\/[^/]+\/(?:(?:export\/)?[^/]+\.csv|module-rows|archive)$/;

async function countPushPongs(page: Page): Promise<void> {
  await page.addInitScript(
    ({ pong, path }) => {
      let received = 0;
      const dispatch = EventTarget.prototype.dispatchEvent;
      EventTarget.prototype.dispatchEvent = function (this: EventTarget, event: Event): boolean {
        if (
          event instanceof MessageEvent &&
          event.data === pong &&
          this instanceof WebSocket &&
          new URL(this.url).pathname.startsWith(path)
        ) {
          received += 1;
        }
        return dispatch.call(this, event);
      };
      Object.defineProperty(globalThis, "__e2ePushPongs", { get: () => received });
    },
    { pong: REALTIME_KEEPALIVE.pong, path: "/realtime/" },
  );
}

const pushPongs = (page: Page): Promise<number> =>
  page.evaluate(() => Number(Reflect.get(globalThis, "__e2ePushPongs") ?? 0));

async function countRailSlides(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let runs = 0;
    document.addEventListener(
      "transitionrun",
      (event) => {
        if (
          event.propertyName === "width" &&
          event.target instanceof Element &&
          event.target.matches("[data-rail]")
        ) {
          runs += 1;
        }
      },
      true,
    );
    Object.defineProperty(globalThis, "__e2eRailSlides", { get: () => runs });
  });
}

const railSlides = (page: Page): Promise<number> =>
  page.evaluate(() => Number(Reflect.get(globalThis, "__e2eRailSlides") ?? -1));

const RAIL_ROWS = [
  "Overview",
  "Events",
  "Checklist",
  "Run sheet",
  "Budget",
  "Vendors — locked. Included with Crimson.",
  "Guests",
  "Seating",
  "Invite",
  "Registry",
  "Settings",
] as const;

const RAIL_EXPANDED = 224;
const RAIL_COLLAPSED = 42;

interface ReturnTraffic {
  readonly opens: number;
  readonly listReads: number;
  readonly listSettled: number;
}

async function countReturnTraffic(page: Page, listUrl: string): Promise<void> {
  await page.addInitScript(
    ({ path, url }) => {
      let opens = 0;
      let listReads = 0;
      let listSettled = 0;
      const settled = (): void => {
        listSettled += 1;
      };
      const dispatch = EventTarget.prototype.dispatchEvent;
      EventTarget.prototype.dispatchEvent = function (this: EventTarget, event: Event): boolean {
        if (
          event.type === "open" &&
          this instanceof WebSocket &&
          new URL(this.url).pathname.startsWith(path)
        ) {
          opens += 1;
        }
        return dispatch.call(this, event);
      };
      const send = globalThis.fetch;
      Reflect.set(
        globalThis,
        "fetch",
        (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const request = input instanceof Request ? input : null;
          const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
          if ((request ? request.url : String(input)) !== url || method !== "GET") {
            return send(input, init);
          }
          listReads += 1;
          return send(input, init).then(
            (response) => {
              if (!response.ok) {
                settled();
                return response;
              }
              const body = response.json.bind(response);
              response.json = () => body().finally(settled);
              return response;
            },
            (error: unknown) => {
              settled();
              throw error;
            },
          );
        },
      );
      Object.defineProperty(globalThis, "__e2eReturnTraffic", {
        get: (): ReturnTraffic => ({ opens, listReads, listSettled }),
      });
    },
    { path: "/realtime/", url: listUrl },
  );
}

const returnTraffic = (page: Page): Promise<ReturnTraffic> =>
  page.evaluate(() => Reflect.get(globalThis, "__e2eReturnTraffic") as ReturnTraffic);

test("cire-checklist-starter", async ({ page, flow }) => {
  await logApiCalls(page, ORIGINS.cireApi);
  await countPushPongs(page);
  await countReturnTraffic(page, `${ORIGINS.cireApi}/api/organiser/weddings`);
  const menuChunkRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("MenuSheet")) menuChunkRequests.push(request.url());
  });
  const creates: string[] = [];
  const watchCreates = (request: Request): void => {
    if (request.method() === "POST" && request.url() === CREATE_WEDDING)
      creates.push(request.url());
  };
  page.on("request", watchCreates);
  await signInToCireHost(flow, page, { arriveAt: CLAIM_ARRIVAL });

  const form = page.locator("form").filter({
    has: page.getByRole("textbox", { name: "Wedding name" }),
  });
  const arrived = await flow.step("find the names in the create form", async () => {
    const field = form.getByRole("textbox", { name: "Wedding name" });
    await expect(field).toBeVisible();
    mkdirSync(resolve(SCREENSHOT_DIR, "cire-checklist-starter"), { recursive: true });
    const toolbar = await page.addStyleTag({
      content: "astro-dev-toolbar { display: none !important; }",
    });
    await form.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", "portal-name-prefill.png"),
      animations: "disabled",
    });
    await toolbar.evaluate((style) => style.parentNode?.removeChild(style));
    return {
      value: await field.inputValue(),
      search: await page.evaluate(() => window.location.search),
    };
  });
  flow.check("portal: the create form opens with the couple's names", "Amara & Sam", arrived.value);
  flow.check("portal: the names leave the address once read", "", arrived.search);

  await flow.step("cancel the create form", async () => {
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: /Create a wedding/ })).toBeVisible();
    await expect(form).toHaveCount(0);
  });
  page.off("request", watchCreates);
  flow.check("portal: nothing asked cire-api to create a wedding", 0, creates.length);

  await flow.step("open the wedding's checklist", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/checklist`);
    await expect(page.getByRole("button", { name: "Preview the starter checklist" })).toBeVisible();
  });

  let lateGroups = -1;
  const offered = await flow.step("preview the starter checklist", async () => {
    await page.getByRole("button", { name: "Preview the starter checklist" }).click();
    const dialog = page.getByRole("dialog", { name: "Starter checklist" });
    const add = dialog.getByRole("button", { name: /^Add \d+ tasks$/ });
    await expect(add).toBeEnabled();
    await expect(dialog.getByRole("checkbox", { name: firstItem.title })).toBeChecked();
    lateGroups = await dialog.getByRole("heading", { name: "Check these first" }).count();
    return Number((await add.textContent())?.match(/\d+/)?.[0] ?? 0);
  });
  flow.check("the dialog ticks a task to add", true, offered > 0);
  flow.check("no date has passed, so no group to check first", 0, lateGroups);

  const applied = await flow.step("add the ticked tasks", async () => {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url() ===
          `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/tasks/templates/starter`,
    );
    await page.getByRole("button", { name: `Add ${offered} tasks` }).click();
    const status = (await response).status();
    await expect(page.getByRole("dialog", { name: "Starter checklist" })).toBeHidden();
    await expect(page.getByText(`Added ${offered} tasks to your checklist.`)).toBeVisible();
    return status;
  });
  flow.check("starter applied", 200, applied);

  const firstShown = await flow.step("see the first task on the checklist", () =>
    taskDueDate(page, firstItem.title, firstItem.dueAt),
  );
  flow.check("checklist: the first task shows its date", firstItem.dueAt, firstShown);

  const added = queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM tasks WHERE wedding_id = ? AND template_id = 'starter'",
    weddingId,
  );
  flow.check("tasks rows from the starter, one per ticked item", offered, added?.n ?? -1);
  const first = queryOne<{
    title: string;
    timeframe_bucket: string;
    due_at: string | null;
    due_source: string;
    status: string;
    created_at: number;
  }>(
    DB_FILES.cire,
    "SELECT title, timeframe_bucket, due_at, due_source, status, created_at FROM tasks WHERE wedding_id = ? AND template_id = 'starter' AND template_item = ?",
    weddingId,
    firstItem.key,
  );
  flow.check("first task's title", firstItem.title, first?.title ?? "missing");
  flow.check(
    "first task's bucket",
    firstItem.timeframeBucket,
    first?.timeframe_bucket ?? "missing",
  );
  flow.check(
    "first task due a year before the month's 1st",
    firstItem.dueAt,
    first?.due_at ?? "none",
  );
  flow.check("first task's due date follows the wedding", "template", first?.due_source ?? "");
  flow.check("first task is open", "open", first?.status ?? "missing");
  flow.check("tasks row written on the suite clock", true, onSuiteClock(first?.created_at));

  const keepalive = await flow.step("let one push keepalive interval pass", async () => {
    await page.clock.runFor(REALTIME_KEEPALIVE.intervalMs);
    await expect
      .poll(() => pushPongs(page))
      .toBeGreaterThanOrEqual(1)
      .catch(() => undefined);
    return { pings: flow.realtimePings(), pongs: await pushPongs(page) };
  });
  flow.check("portal: the hub stand-in received the socket's ping", true, keepalive.pings >= 1);
  flow.check("portal: the socket received the stand-in's pong", true, keepalive.pongs >= 1);

  const hidden = await flow.step("hide the tab until its push socket closes", async () => {
    const before = await returnTraffic(page);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.clock.fastForward(2 * REALTIME_KEEPALIVE.intervalMs);
    return { before, after: await returnTraffic(page) };
  });
  flow.check(
    "hidden: the portal reads no wedding list",
    0,
    hidden.after.listReads - hidden.before.listReads,
  );

  const shown = await flow.step("show the tab again", async () => {
    const topics = flow.realtimeTopics().length;
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect
      .poll(async () => {
        const now = await returnTraffic(page);
        return now.opens === hidden.after.opens + 1 && now.listSettled === now.listReads;
      })
      .toBe(true);
    return { after: await returnTraffic(page), topics: flow.realtimeTopics().length - topics };
  });
  flow.check("shown: the push socket reaches the stand-in again", 1, shown.topics);
  flow.check(
    "shown: the portal reads the wedding list once",
    1,
    shown.after.listReads - hidden.after.listReads,
  );

  const nav = page.getByRole("navigation", { name: "Wedding modules" });
  const railWidth = async (): Promise<number> => Math.round((await nav.boundingBox())?.width ?? -1);
  const panelHeading = page.getByRole("heading", { level: 2, name: "Checklist", exact: true });
  const panelLeft = async (): Promise<number> => (await panelHeading.boundingBox())?.x ?? -1;
  const vendors = nav.getByRole("button", { name: RAIL_ROWS[5], exact: true });

  const railLabels = page.locator("[data-rail-tip]");
  const railRow = (name: string) =>
    nav.getByRole(
      "button",
      name === "Guests" || name === "Checklist"
        ? { name: new RegExp(`^${name}(,|$)`) }
        : { name, exact: true },
    );
  const labelsOnFocus = async (name: string): Promise<number> => {
    await railRow(name).focus();
    return railLabels.count();
  };

  const collapsed = await flow.step("collapse the module rail", async () => {
    const toggle = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await railWidth()).toBe(RAIL_EXPANDED);
    const expandedLabels = await labelsOnFocus("Overview");
    const before = await panelLeft();
    await toggle.click();
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(expand).toBeFocused();
    await expect.poll(railWidth).toBe(RAIL_COLLAPSED);
    let reachable = 0;
    for (const name of RAIL_ROWS) {
      if (await railRow(name).isVisible()) reachable += 1;
    }
    return {
      expandedLabels,
      width: await railWidth(),
      gave: before - (await panelLeft()),
      reachable,
    };
  });
  flow.check("rail: expanded, a focused row shows no label", 0, collapsed.expandedLabels);
  flow.check("rail: collapsed to its icons, in px", RAIL_COLLAPSED, collapsed.width);
  flow.check("rail: the panel took the width the rail gave up", true, collapsed.gave >= 160);
  flow.check(
    "rail: every module still a button by its name",
    RAIL_ROWS.length,
    collapsed.reachable,
  );

  const tile = await flow.step("focus the collapsed rail's wedding card", async () => {
    await page.keyboard.press("Tab");
    const card = nav.getByRole("img");
    await expect(card).toBeFocused();
    await expect(page.locator("[data-rail-tip]", { hasText: STORED_MONTH.words })).toBeVisible();
    return (await card.getAttribute("aria-label")) ?? "";
  });
  flow.check("rail: the collapsed card takes focus, named by the month", STORED_MONTH.words, tile);

  const named = await flow.step("name a module from the collapsed rail", async () => {
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("button", { name: "Overview", exact: true })).toBeFocused();
    const label = page.locator("[data-rail-tip]", { hasText: "Overview" });
    await expect(label).toBeVisible();
    return (await label.locator("span > span").allTextContents()).join(" / ");
  });
  flow.check(
    "rail: a focused row shows its label and its hint",
    "Overview / Your wedding at a glance",
    named,
  );

  await countRailSlides(page);
  const reloaded = await flow.step("reload with the rail collapsed", async () => {
    await page.reload();
    await expect(panelHeading).toBeVisible();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    return { width: await railWidth(), slides: await railSlides(page) };
  });
  flow.check("rail: still collapsed after a reload, in px", RAIL_COLLAPSED, reloaded.width);
  flow.check("rail: painted collapsed, with no slide on load", 0, reloaded.slides);

  const card = await flow.step(
    "open and close a locked module's card from the collapsed rail",
    async () => {
      const offer = page.getByRole("dialog", { name: "Vendors & directory" });
      const upgrade = offer.getByRole("button", { name: "Upgrade to Crimson" });
      await vendors.click();
      await expect(upgrade).toBeFocused();
      const eyebrow = (await offer.getByText(/^Included with /).textContent()) ?? "";
      await vendors.click();
      await expect(offer).toBeHidden();
      const closedByClick = !(await offer.isVisible());
      await vendors.press("Enter");
      await expect(upgrade).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(offer).toBeHidden();
      await expect(vendors).toBeFocused();
      return {
        eyebrow,
        closedByClick,
        returned: await vendors.evaluate((row) => row === document.activeElement),
      };
    },
  );
  flow.check(
    "rail: a press on a locked icon opens its card",
    "Included with Crimson",
    card.eyebrow,
  );
  flow.check("rail: a second click on the locked icon closes its card", true, card.closedByClick);
  flow.check("rail: Escape hands focus back to the locked row", true, card.returned);

  const upgrade = await flow.step(
    "press Upgrade on a Gold wedding, and see Crimson's step price",
    async () => {
      const catalogue = page.waitForResponse(
        (res) =>
          res.url() === `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/upgrade/catalogue`,
      );
      await vendors.click();
      await page
        .getByRole("dialog", { name: "Vendors & directory" })
        .getByRole("button", { name: "Upgrade to Crimson" })
        .click();
      const dialog = page.getByRole("dialog", { name: "Upgrade: Crimson" });
      const price = dialog.locator("p", { hasText: "one-off" }).first();
      await expect(price).toBeVisible();
      const response = await catalogue;
      const offers =
        ((await response.json()) as { upgrades?: Array<{ tier?: unknown; amountMinor?: unknown }> })
          .upgrades ?? [];
      const priceText = (await price.textContent())?.replace(/\s+/g, " ").trim() ?? "";
      const payEnabled = await dialog
        .getByRole("button", { name: "Continue to payment" })
        .isEnabled();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      return {
        status: response.status(),
        offers: offers.map((o) => `${String(o.tier)} ${String(o.amountMinor)}`).join(", "),
        priceText,
        payEnabled,
      };
    },
  );
  flow.check("upgrade: cire-api answers the catalogue", 200, upgrade.status);
  flow.check(
    "upgrade: a Gold wedding is offered Crimson at the step price",
    "crimson 5000",
    upgrade.offers,
  );
  flow.check("upgrade: the dialog shows 50.00", true, upgrade.priceText.includes("50.00"));
  flow.check("upgrade: never Crimson's full 149.00", false, upgrade.priceText.includes("149.00"));
  flow.check("upgrade: the dialog offers payment", true, upgrade.payEnabled);

  const expanded = await flow.step("expand the module rail", async () => {
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect.poll(railWidth).toBe(RAIL_EXPANDED);
    await expect(nav.getByText("Run sheet", { exact: true })).toBeVisible();
    const labels = await labelsOnFocus("Overview");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.getByRole("main").hover({ position: { x: 8, y: 8 } });
    await expect(railLabels).toHaveCount(0);
    return { width: await railWidth(), slides: await railSlides(page), labels };
  });
  flow.check("rail: expanded again, in px", RAIL_EXPANDED, expanded.width);
  flow.check("rail: the press slides it open, the one slide since the reload", 1, expanded.slides);
  flow.check("rail: expanded again, a focused row shows no label", 0, expanded.labels);

  const stuck = await flow.step("scroll the checklist under the top bar", async () => {
    const tall = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: tall.width, height: 400 });
    const railTop = (await nav.boundingBox())?.y ?? 0;
    const want = Math.round(railTop) - 10;
    await page.evaluate((by) => window.scrollBy(0, by), want);
    const scrolled = await page.evaluate(() => window.scrollY);
    const bar = await page.getByRole("banner").boundingBox();
    const rail = await nav.boundingBox();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.setViewportSize(tall);
    return {
      far: scrolled >= want,
      below: bar !== null && rail !== null && rail.y >= bar.y + bar.height,
    };
  });
  flow.check("rail: the page scrolled past the rail's own place", true, stuck.far);
  flow.check("rail: sticks below the top bar", true, stuck.below);

  const desk = page.viewportSize();
  const phoneBar = page.getByRole("navigation", { name: "Main modules" });
  const menu = page.getByRole("dialog", { name: "Wedding modules" });
  const phone = await flow.step(
    "on a phone, move between modules from the bottom bar",
    async () => {
      const deskFetched = menuChunkRequests.length > 0;
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
      await expect(phoneBar).toBeVisible();
      const box = await phoneBar.boundingBox();
      const more = phoneBar.getByRole("button", { name: "Checklist, open wedding navigation" });
      await expect(more).toBeVisible();
      await phoneBar.getByRole("button", { name: "Guests", exact: true }).click();
      await page.waitForURL(/\/guests/);
      const guestsMarked =
        (await phoneBar
          .getByRole("button", { name: "Guests", exact: true })
          .getAttribute("aria-current")) ?? "";
      await phoneBar.getByRole("button", { name: "More, open wedding navigation" }).click();
      await expect(menu).toBeVisible();
      const tiles = await menu.getByRole("button").count();
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", "phone-menu.png"),
        animations: "disabled",
      });
      await menu.getByRole("button", { name: /^Vendors — locked/ }).click();
      const offer = await page.getByText("Included with Crimson").first().isVisible();
      await page.keyboard.press("Escape");
      await menu.getByRole("button", { name: "Checklist", exact: true }).click();
      await expect(menu).toBeHidden();
      await page.waitForURL(/\/checklist/);
      await more.click();
      await expect(menu).toBeVisible();
      await expect
        .poll(async () => {
          const b = await menu.boundingBox();
          return b ? Math.round(b.y + b.height) : -1;
        })
        .toBe(844);
      const sheetBox = (await menu.boundingBox())!;
      const title = (await menu.getByRole("heading", { name: "Wedding modules" }).boundingBox())!;
      const grab = { x: title.x + 4, y: title.y + title.height / 2 };
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x, grab.y + sheetBox.height * 0.5, { steps: 12 });
      await page.mouse.up();
      await expect(menu).toBeHidden();
      const focusBack = await more.evaluate((el) => el === document.activeElement);
      return {
        deskFetched,
        phoneFetched: menuChunkRequests.length > 0,
        focusBack,
        sheetFoot: Math.round(sheetBox.y + sheetBox.height),
        atFoot: box !== null && Math.abs(box.y + box.height - 844) <= 1,
        guestsMarked,
        tiles,
        offer,
        back: await more.isVisible(),
      };
    },
  );
  flow.check("phone: the bar sits at the foot of the screen", true, phone.atFoot);
  flow.check("phone: a tab press opens its module, marked current", "page", phone.guestsMarked);
  flow.check("phone: More lists every module and its close button", 12, phone.tiles);
  flow.check("phone: a locked tile opens its offer", true, phone.offer);
  flow.check("phone: a tile press returns to the checklist, named on More", true, phone.back);
  flow.check("phone: the menu rises to rest at the screen's foot, in px", 844, phone.sheetFoot);
  flow.check("phone: closed by a drag, the menu gives focus back to More", true, phone.focusBack);
  flow.check("desk: the menu's sheet chunk was never fetched", false, phone.deskFetched);
  flow.check("phone: the bar fetched the menu's sheet chunk", true, phone.phoneFetched);
  await flow.step("back to the desk's width, the rail again", async () => {
    if (desk) await page.setViewportSize(desk);
    await expect(phoneBar).toHaveCount(0);
    await expect(nav).toBeVisible();
  });

  const task = (key: string): { id: string; title: string } => {
    const found = queryOne<{ id: string; title: string }>(
      DB_FILES.cire,
      "SELECT id, title FROM tasks WHERE wedding_id = ? AND template_id = 'starter' AND template_item = ?",
      weddingId,
      key,
    );
    if (!found) throw new Error(`no starter task ${key}`);
    return found;
  };
  const taskRows = (id: string): number =>
    queryOne<{ n: number }>(DB_FILES.cire, "SELECT count(*) AS n FROM tasks WHERE id = ?", id)?.n ??
    -1;
  const rowOf = (title: string) => taskRow(page, title);
  const taskUrl = (id: string): string =>
    `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/tasks/${encodeURIComponent(id)}`;
  const deletesSent: string[] = [];
  const watchDeletes = (request: Request): void => {
    if (request.method() === "DELETE") deletesSent.push(request.url());
  };
  page.on("request", watchDeletes);
  const takenBack = task(DELETED.takenBack);
  const runOut = task(DELETED.runOut);
  const leftWith = task(DELETED.leftWith);

  const undone = await flow.step("delete a task and take it back with Undo", async () => {
    await (
      await openTask(page, takenBack.title)
    )
      .getByRole("button", { name: "Delete task" })
      .click();
    await expect(rowOf(takenBack.title)).toHaveCount(0);
    await page.getByRole("button", { name: `Undo deleting “${takenBack.title}”` }).click();
    await expect(page.getByText(`Restored “${takenBack.title}”`)).toBeVisible();
    await expect(rowOf(takenBack.title)).toHaveCount(1);
    await page.mouse.move(0, 0);
    return { onPage: await rowOf(takenBack.title).count() };
  });
  flow.check("undo: the task is back on the checklist", 1, undone.onPage);

  const ranOut = await flow.step("delete a task and let its toast run out", async () => {
    await (await openTask(page, runOut.title)).getByRole("button", { name: "Delete task" }).click();
    await expect(page.getByText(`Deleted “${runOut.title}”`)).toBeVisible();
    const during = taskRows(runOut.id);
    const answered = page.waitForResponse(
      (res) => res.request().method() === "DELETE" && res.url() === taskUrl(runOut.id),
    );
    await page.clock.runFor(UNDO_WINDOW_MS + 1_000);
    const status = (await answered).status();
    await expect(rowOf(runOut.title)).toHaveCount(0);
    return { during, status };
  });
  flow.check("toast up: the task's row is still in cire-api", 1, ranOut.during);
  flow.check("toast gone: cire-api answered the DELETE", 200, ranOut.status);
  flow.check("toast gone: the task's row has left cire-api", 0, taskRows(runOut.id));

  const left = await flow.step("delete a task and leave the page at once", async () => {
    await (
      await openTask(page, leftWith.title)
    )
      .getByRole("button", { name: "Delete task" })
      .click();
    await expect(page.getByText(`Deleted “${leftWith.title}”`)).toBeVisible();
    const during = taskRows(leftWith.id);
    await page.goto("about:blank");
    await expect.poll(() => taskRows(leftWith.id)).toBe(0);
    return { during };
  });
  flow.check("leaving: the task's row was in cire-api until the page went", 1, left.during);
  flow.check("leaving: the DELETE sent on pagehide reached cire-api", 0, taskRows(leftWith.id));

  const back = await flow.step("come back to the checklist", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/checklist`);
    await showTask(page, takenBack.title);
    return {
      runOut: await timesListed(page, runOut.title),
      leftWith: await timesListed(page, leftWith.title),
    };
  });
  page.off("request", watchDeletes);
  flow.check("back: the task whose toast ran out stays gone", 0, back.runOut);
  flow.check("back: the task deleted on the way out stays gone", 0, back.leftWith);
  flow.check(
    "undo: no DELETE ever sent for the task taken back",
    0,
    deletesSent.filter((url) => url === taskUrl(takenBack.id)).length,
  );
  flow.check("undo: the task's row never left cire-api", 1, taskRows(takenBack.id));

  const heldBy = (id: string): string =>
    queryOne<{ held: string }>(
      DB_FILES.cire,
      "SELECT title || ', ' || due_at || ', ' || due_source AS held FROM tasks WHERE id = ?",
      id,
    )?.held ?? "none";
  const seededDue = heldBy(takenBack.id).split(", ").at(-2) ?? "none";
  const newTitle = "Draft the guest list with Sam";
  const saveTask = async (title: string, change: (details: Locator) => Promise<void>) => {
    const details = await openTask(page, title);
    const answered = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url() === taskUrl(takenBack.id),
    );
    await change(details);
    return JSON.stringify((await answered).request().postDataJSON());
  };
  const retitled = await flow.step("change a starter task's title", () =>
    saveTask(takenBack.title, async (details) => {
      await expect(details.getByLabel("Due", { exact: true })).toHaveValue(seededDue);
      const field = details.getByLabel("Task", { exact: true });
      await field.fill(newTitle);
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", "task-edit.png"),
        animations: "disabled",
      });
      await field.press("Enter");
    }),
  );
  flow.check("edit: the new title is sent alone", JSON.stringify({ title: newTitle }), retitled);
  flow.check(
    "edit: the task's due date still follows the wedding",
    `${newTitle}, ${seededDue}, template`,
    heldBy(takenBack.id),
  );
  const redated = await flow.step("change its due date", async () => {
    const sent = await saveTask(newTitle, (details) =>
      details.getByLabel("Due", { exact: true }).fill("2098-09-01"),
    );
    await expect(
      page.getByTestId("tasks-2098-09").getByRole("checkbox", { name: newTitle, exact: true }),
    ).toBeVisible();
    await closeTask(page);
    return sent;
  });
  flow.check("edit: the new date is sent alone", '{"dueAt":"2098-09-01"}', redated);
  flow.check(
    "edit: the date is now the couple's own",
    `${newTitle}, 2098-09-01, manual`,
    heldBy(takenBack.id),
  );

  await page.screenshot({
    path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", "rail-expanded.png"),
    animations: "disabled",
  });
  const cached = CIRE_ORGANISER.cache;
  const weddingApi = `/api/organiser/weddings/${cached.weddingId}/`;
  await page.clock.setFixedTime(await page.evaluate(() => Date.now()));
  const visits: VisitLog[] = [];
  const logged = async (
    name: string,
    expected: string,
    content: ViewContent,
    act: () => Promise<unknown>,
    after?: { read: string; answered: () => Promise<unknown> },
  ): Promise<VisitLog> => {
    const log = await flow.step(`visit ${name}`, () =>
      visit(page, name, content, act, after?.answered),
    );
    visits.push(log);
    flow.check(
      `request log: ${name}, read before it drew`,
      expected,
      readsBeforeDraw(log, weddingApi),
    );
    flow.check(
      `request log: ${name}, read after it drew`,
      after?.read ?? "",
      readsAfterDraw(log, weddingApi),
    );
    return log;
  };
  const toModule = (name: string | RegExp) => () =>
    nav.getByRole("button", typeof name === "string" ? { name, exact: true } : { name }).click();
  const GUESTS_ROW = /^Guests, \d+ of \d+ replied$/;
  const guestsRowName = () =>
    nav.getByRole("button", { name: /^Guests/ }).getAttribute("aria-label");
  const toTab = (name: string) => () => page.getByRole("tab", { name, exact: true }).click();
  const responseTo =
    (method: string, path: string, base = `${ORIGINS.cireApi}${weddingApi}`) =>
    () =>
      page.waitForResponse((r) => r.request().method() === method && r.url() === `${base}${path}`);
  const STARTER_BUTTON: ViewContent = { selector: "button", text: "Preview the starter checklist" };
  const STARTER_ITEM: ViewContent = {
    selector: '[aria-labelledby="checklist-starter-title"] input[type="checkbox"]',
  };
  const OVERVIEW: ViewContent = { selector: "p", text: "attending across" };
  const HOUSEHOLDS: ViewContent = { selector: "td", text: cached.code };
  const GUEST_EDITOR: ViewContent = { selector: `[aria-label="Remove ${cached.ada}"]` };
  const RSVPS: ViewContent = { selector: `[aria-label="Edit reply for ${cached.ada} Alpha"]` };
  const EVENTS_EDITOR: ViewContent = { selector: '[data-testid="event-list"]' };
  const starterDialog = page.getByRole("dialog", { name: "Starter checklist" });
  const cancelStarter = () =>
    flow.step("close the starter checklist", async () => {
      await starterDialog.getByRole("button", { name: "Cancel" }).click();
      await expect(starterDialog).toBeHidden();
    });

  await logged("checklist, first visit", "events · rsvps · settings · tasks", STARTER_BUTTON, () =>
    page.goto(`${ORIGINS.cireHost}/#/w/${cached.weddingId}/checklist`),
  );
  const weddingCard = nav.getByRole("group", { name: "Countdown and replies" });
  await expect(weddingCard).toBeVisible();
  flow.check(
    "rail: the wedding card says the days, the next event, its day and the replies",
    true,
    /^\d+ days to go\s*Ceremony\s*Saturday 20 June 2099\s*1 of 4 replied$/.test(
      (await weddingCard.textContent()) ?? "",
    ),
  );
  await logged("starter checklist, first opening", "tasks/templates/starter", STARTER_ITEM, () =>
    page.getByRole("button", { name: "Preview the starter checklist" }).click(),
  );
  await cancelStarter();
  await logged(
    "budget, first visit",
    "budget",
    { selector: "p", text: "No budget items yet" },
    toModule("Budget"),
  );
  await logged("checklist, second visit", "", STARTER_BUTTON, toModule("Checklist"));
  await logged("starter checklist, second opening", "", STARTER_ITEM, () =>
    page.getByRole("button", { name: "Preview the starter checklist" }).click(),
  );
  await cancelStarter();

  await logged("overview, first visit", "guests · rsvp-changes", OVERVIEW, toModule("Overview"));
  flow.check("overview: the rail leaves the countdown out", 0, await weddingCard.count());
  flow.check(
    "overview: the rail greets the signed-in host by name over the day",
    true,
    new RegExp(
      `^Welcome back,\\s*${CIRE_ORGANISER.name}\\s*(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? \\d{1,2} [A-Z][a-z]+$`,
    ).test((await nav.getByRole("group", { name: "Welcome" }).textContent()) ?? ""),
  );
  await nav.screenshot({
    path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", "rail-welcome.png"),
    animations: "disabled",
  });
  flow.check(
    "overview: the changes card counts the household that replied",
    true,
    await page.getByText("1 household changed their RSVP").isVisible(),
  );
  flow.check(
    "rail: the Guests row counts replies over invitations, read once as the wedding opened",
    "Guests, 1 of 4 replied",
    (await guestsRowName()) ?? "",
  );
  await logged("households, first visit", "invite", HOUSEHOLDS, toModule(GUESTS_ROW));
  await logged(
    "guest editor, first visit",
    "changes/head · events · guests · households",
    GUEST_EDITOR,
    toTab("Edit"),
  );
  await logged("RSVPs, first visit", "rsvp-changes/rows · rsvps", RSVPS, toTab("RSVPs"), {
    read: "",
    answered: responseTo("POST", "rsvp-changes/seen"),
  });
  const adaRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: `Edit reply for ${cached.ada} Alpha` }) });
  flow.check("RSVPs: Ada's reply is marked New", true, await adaRow.getByText("New").isVisible());
  await logged("guest editor, second visit", "", GUEST_EDITOR, toTab("Edit"), {
    read: "changes/head",
    answered: responseTo("GET", "changes/head"),
  });
  await logged("RSVPs, second visit", "", RSVPS, toTab("RSVPs"), {
    read: "rsvp-changes/rows",
    answered: responseTo("GET", "rsvp-changes/rows"),
  });
  await logged("households, second visit", "", HOUSEHOLDS, toTab("Households"));
  await logged(
    "overview, after the RSVPs were seen",
    "rsvp-changes",
    OVERVIEW,
    toModule("Overview"),
  );
  flow.check(
    "overview: the changes card has nothing unseen",
    true,
    await page.getByText("Nothing new since your last visit.", { exact: true }).isVisible(),
  );

  const PROFILE: ViewContent = { selector: "label", text: "Wedding name" };
  const COHOSTS: ViewContent = { selector: "div", text: `@${CIRE_ORGANISER.handle}` };
  const INVITE: ViewContent = { selector: '[aria-label="Invite frame"]' };
  await logged("settings profile, first visit", "settings", PROFILE, toModule("Settings"));
  await logged("co-hosts, first visit", "hosts", COHOSTS, toTab("Co-hosts"));
  await logged("settings profile, second visit", "settings", PROFILE, toTab("Profile"));
  await logged("co-hosts, second visit", "", COHOSTS, toTab("Co-hosts"));
  await logged("invite builder, first visit", "invite", INVITE, toModule("Invite"));
  await logged("overview, between invite builder visits", "", OVERVIEW, toModule("Overview"));
  await logged("invite builder, second visit", "invite", INVITE, toModule("Invite"));

  await flow.step("open the events list", async () => {
    await toModule("Events")();
    await expect(page.getByRole("tab", { name: "List", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
  await logged("events editor, first visit", "", EVENTS_EDITOR, toTab("Edit"), {
    read: "changes/head",
    answered: responseTo("GET", "changes/head"),
  });
  const renamed = await flow.step(
    `rename the ${cached.reception} to ${cached.renamed}`,
    async () => {
      const drawer = page.getByRole("dialog", { name: "Edit event" });
      await page
        .getByTestId("event-list")
        .getByRole("listitem")
        .filter({ has: page.getByText(cached.reception, { exact: true }) })
        .getByRole("button", { name: "Edit", exact: true })
        .click();
      await drawer.getByLabel("Event name").fill(cached.renamed);
      await drawer.getByRole("button", { name: "Done" }).click();
      await expect(drawer).toBeHidden();
      const preview = responseTo("POST", "changes/preview")();
      await page.getByRole("button", { name: "Save changes" }).click();
      expect((await preview).status(), "preview").toBe(200);
      const apply = responseTo("POST", "changes/apply")();
      const reload = responseTo("GET", "events")();
      await page
        .getByRole("dialog", { name: "Review changes before applying" })
        .getByRole("button", { name: "Confirm & save" })
        .click();
      const status = (await apply).status();
      await reload;
      await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
      return status;
    },
  );
  flow.check("events editor: the rename is saved", 200, renamed);
  await logged(
    "overview, after the rename",
    "guests · rsvps · tasks",
    OVERVIEW,
    toModule("Overview"),
  );
  flow.check(
    "overview: the replies name the renamed event",
    1,
    await page
      .getByRole("list", { name: "Attending by event", exact: true })
      .getByRole("listitem")
      .filter({ has: page.getByText(cached.renamed, { exact: true }) })
      .count(),
  );

  await logged("households, after the rename", "", HOUSEHOLDS, toModule(GUESTS_ROW));
  await logged(
    "RSVPs, after the Overview read them",
    "rsvp-changes/rows · rsvps",
    RSVPS,
    toTab("RSVPs"),
  );
  const recorded = await flow.step(
    `record ${cached.bo} attending the ${cached.ceremony}`,
    async () => {
      await page.getByRole("button", { name: `Record reply for ${cached.bo} Alpha` }).click();
      await page.getByLabel("Status").selectOption("attending");
      const saved = responseTo("PUT", `guests/gst_e2e_cache_bo/rsvps/evt_e2e_cache_ceremony`)();
      await page.getByRole("button", { name: "Save reply" }).click();
      return (await saved).status();
    },
  );
  flow.check("RSVPs: the reply is recorded", 200, recorded);
  await expect
    .poll(guestsRowName)
    .toBe("Guests, 2 of 4 replied")
    .catch(() => undefined);
  flow.check(
    "rail: the Guests row counts the recorded reply, with no reload",
    "Guests, 2 of 4 replied",
    (await guestsRowName()) ?? "",
  );
  await logged("overview, after a reply was recorded", "", OVERVIEW, toModule("Overview"));
  flow.check(
    "overview: the Ceremony counts the recorded reply",
    "2",
    (
      await page
        .getByRole("list", { name: "Attending by event", exact: true })
        .getByRole("listitem")
        .filter({ has: page.getByText(cached.ceremony, { exact: true }) })
        .getByText(/^\d+$/)
        .allInnerTexts()
    ).join(" "),
  );

  const elsewhere = await flow.step(
    `${cached.ada} replies to the ${cached.renamed} on the invitation`,
    async () => {
      writeRow(
        DB_FILES.cire,
        "INSERT INTO rsvps (id, guest_id, event_id, status, created_at) VALUES (?, ?, ?, 'attending', ?)",
        "rsvp_e2e_cache_ada_reception",
        "gst_e2e_cache_ada",
        "evt_e2e_cache_reception",
        Math.floor(suiteNow() / 1000),
      );
      const rsvpsSent = () =>
        page.evaluate(
          (path) =>
            (Reflect.get(globalThis, "__e2eApiCalls") as { method: string; path: string }[]).filter(
              (call) => call.method === "GET" && call.path === path,
            ).length,
          `${weddingApi}rsvps`,
        );
      const before = await rsvpsSent();
      await page.clock.setFixedTime((await page.evaluate(() => Date.now())) + 40_000);
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.clock.runFor(2 * REPLIES_REFRESH_MS);
      const hiddenReads = (await rsvpsSent()) - before;
      await page.evaluate(() => {
        Reflect.deleteProperty(document, "visibilityState");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect.poll(guestsRowName).toBe("Guests, 3 of 4 replied");
      const shownReads = (await rsvpsSent()) - before - hiddenReads;
      await nav.screenshot({
        path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", "rail-guests-count.png"),
        animations: "disabled",
      });
      return { hiddenReads, reads: shownReads, name: (await guestsRowName()) ?? "" };
    },
  );
  flow.check(
    "rail: hidden past two refresh intervals, the replies are not read",
    0,
    elsewhere.hiddenReads,
  );
  flow.check("rail: back in front, the replies are read once", 1, elsewhere.reads);
  flow.check(
    "rail: the Guests row picks up a reply made on the invitation, with no reload",
    "Guests, 3 of 4 replied",
    elsewhere.name,
  );
  await page.clock.setSystemTime(suiteNow());
  mkdirSync(resolve(ARTIFACT_DIR, "request-logs"), { recursive: true });
  writeFileSync(
    resolve(ARTIFACT_DIR, "request-logs", "cire-checklist-starter.json"),
    `${JSON.stringify(visits, null, 2)}\n`,
  );

  const dueOf = (expected: string) => taskDueDate(page, firstItem.title, expected);
  const shot = (name: string) =>
    page.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", name),
      animations: "disabled",
    });
  const weddingUrl = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/`;

  const moved = await flow.step("choose another month in Settings", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/settings`);
    await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    const field = page.getByRole("group", { name: "Wedding month" });
    const month = field.getByRole("combobox", { name: "Month", exact: true });
    const year = field.getByRole("combobox", { name: "Year", exact: true });
    await expect(month).toHaveValue(STORED_MONTH.month);
    await expect(year).toHaveValue(STORED_MONTH.year);
    await month.selectOption({ label: MOVED.month });
    await year.selectOption({ label: MOVED.year });
    const saved = responseTo("PUT", "settings", weddingUrl)();
    await page.getByRole("button", { name: "Save settings" }).click();
    const response = await saved;
    const body = (await response.json()) as { wedding?: { weddingMonth?: string | null } };
    await expect(page.getByText("Settings saved")).toBeVisible();
    return { status: response.status(), month: body.wedding?.weddingMonth ?? "none" };
  });
  flow.check("month: cire-api saved the settings", 200, moved.status);
  flow.check("month: cire-api answers the chosen month", MOVED.stored, moved.month);
  const monthDue = await flow.step("see the first task follow the month", async () => {
    await toModule("Checklist")();
    const due = await dueOf(MOVED.dueAt);
    await shot("month-chosen.png");
    return due;
  });
  flow.check("month: the first task is due a year before its 1st", MOVED.dueAt, monthDue);

  const openEventsEditor = async () => {
    await toModule("Events")();
    await toTab("Edit")();
    await expect(page.getByRole("heading", { name: "Edit your events" })).toBeVisible();
  };
  const review = page.getByRole("dialog", { name: "Review changes before applying" });
  const previewSchedule = async (): Promise<void> => {
    await expect(page.locator("[data-toast-id]")).toHaveCount(0);
    const preview = responseTo("POST", "changes/preview", weddingUrl)();
    await page.getByRole("button", { name: "Save changes" }).click();
    expect((await preview).status(), "preview").toBe(200);
    await expect(review).toBeVisible();
  };
  const applySchedule = async (): Promise<{ status: number; events: number }> => {
    const apply = responseTo("POST", "changes/apply", weddingUrl)();
    const reload = responseTo("GET", "events", weddingUrl)();
    await review.getByRole("button", { name: "Confirm & save" }).click();
    const status = (await apply).status();
    const events = ((await (await reload).json()) as unknown[]).length;
    await expect(review).toBeHidden();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
    return { status, events };
  };

  const eventAdded = await flow.step(`add the ${ADDED_EVENT.name} in that month`, async () => {
    await openEventsEditor();
    await page.getByRole("button", { name: "Add event" }).first().click();
    const drawer = page.getByRole("dialog", { name: "Edit event" });
    await drawer.getByLabel("Event name").fill(ADDED_EVENT.name);
    await drawer.getByRole("button", { name: /^Start date/ }).click();
    await page
      .getByRole("button", { name: "Next month" })
      .click({ clickCount: ADDED_EVENT.monthsAhead });
    await page.getByRole("gridcell", { name: ADDED_EVENT.day, exact: true }).click();
    await drawer.getByLabel("Start time").fill(ADDED_EVENT.time);
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    await previewSchedule();
    return applySchedule();
  });
  flow.check("event: cire-api applied the new event", 200, eventAdded.status);
  flow.check("event: the wedding has one event", 1, eventAdded.events);
  const eventDue = await flow.step("see the first task follow the event", async () => {
    await toModule("Checklist")();
    const due = await dueOf(ADDED_EVENT.dueAt);
    await shot("event-added-checklist.png");
    return { due, card: (await weddingCard.textContent()) ?? "" };
  });
  flow.check("event: the first task is due a year before its day", ADDED_EVENT.dueAt, eventDue.due);
  flow.check(
    "event: the rail's card counts down to it by name",
    true,
    /^\d+ days to go\s*Garden Ceremony\s*Saturday 20 November 2027$/.test(eventDue.card),
  );
  const counted = await flow.step("see the Overview count down to the event", async () => {
    await toModule("Overview")();
    const countdown = page.getByText("Countdown", { exact: true }).locator("xpath=..");
    await expect(countdown).toContainText("days to go");
    await shot("event-added-overview.png");
    return (await countdown.textContent()) ?? "";
  });
  flow.check(
    "event: the Overview counts down to it by name",
    true,
    /^Countdown\s*\d+\s*days to go\s*Garden Ceremony$/.test(counted),
  );

  const eventRemoved = await flow.step(`remove the ${ADDED_EVENT.name}`, async () => {
    await openEventsEditor();
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.message();
      void dialog.accept();
    });
    await page
      .getByTestId("event-list")
      .getByRole("listitem")
      .filter({ has: page.getByText(ADDED_EVENT.name, { exact: true }) })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(page.getByText("No events yet", { exact: true })).toBeVisible();
    await previewSchedule();
    const warned = await review.getByText(/^This deletes every event \(1\)/).isVisible();
    return { asked, warned, ...(await applySchedule()) };
  });
  flow.check(
    "event removed: the editor asks first, by name",
    true,
    eventRemoved.asked.startsWith(`Delete "${ADDED_EVENT.name}"?`),
  );
  flow.check("event removed: the preview says every event goes", true, eventRemoved.warned);
  flow.check("event removed: cire-api applied it", 200, eventRemoved.status);
  flow.check("event removed: the wedding has no events", 0, eventRemoved.events);
  const backDue = await flow.step("see the first task back on the month", async () => {
    await toModule("Checklist")();
    const due = await dueOf(MOVED.dueAt);
    await shot("event-removed-checklist.png");
    return due;
  });
  flow.check("event removed: the first task is due from the 1st again", MOVED.dueAt, backDue);
  const fresh = await flow.step("find the wedding fresh again on the Overview", async () => {
    await toModule("Overview")();
    const started = page.getByRole("region", { name: "Getting started" });
    await expect(started).toBeVisible();
    return started.isVisible();
  });
  flow.check("event removed: the Overview opens as a fresh wedding's", true, fresh);

  const lateRow = (item: { key: string }) =>
    queryOne<{ due_at: string | null; due_source: string }>(
      DB_FILES.cire,
      "SELECT due_at, due_source FROM tasks WHERE wedding_id = ? AND template_item = ?",
      LATE.weddingId,
      item.key,
    );
  const lateUrl = `${ORIGINS.cireApi}/api/organiser/weddings/${LATE.weddingId}/`;
  const lateDay = `${LATE.month}-20`;
  const lateOffer = await flow.step("open the starter five months before a wedding", async () => {
    const now = Math.floor(suiteNow() / 1000);
    writeRow(
      DB_FILES.cire,
      "INSERT INTO weddings (id, slug, display_name, tier, tier_source, tier_granted_by, wedding_month, created_at, updated_at) VALUES (?, 'late-wedding', ?, 'gold', 'comp', 'script:e2e-seed', ?, ?, ?)",
      LATE.weddingId,
      LATE.name,
      LATE.month,
      now,
      now,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES ('evt_e2e_late', ?, 'ceremony', 'Ceremony', ?, ?, 'UTC')",
      LATE.weddingId,
      `${lateDay}T15:00:00+00:00`,
      `${lateDay}T16:00:00+00:00`,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) SELECT 'whost_e2e_late_owner', ?, osn_profile_id, added_by_osn_profile_id, role, created_at FROM wedding_hosts WHERE wedding_id = ? AND role = 'owner'",
      LATE.weddingId,
      weddingId,
    );
    await page.goto("about:blank");
    await page.goto(`${ORIGINS.cireHost}/#/w/${LATE.weddingId}/checklist`);
    await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    await page.getByRole("button", { name: "Preview the starter checklist" }).click();
    await expect(starterDialog.getByRole("checkbox").first()).toBeVisible();
    const groups = await starterDialog.locator("section").evaluateAll((sections) =>
      sections.map((section) => ({
        heading: section.querySelector("h3")?.textContent ?? "",
        says: section.querySelector("p")?.textContent ?? "",
        rows: [...section.querySelectorAll("label")].map((label) => ({
          title:
            [...label.querySelectorAll("span")].find(
              (span) => span.childElementCount === 0 && span.textContent !== "",
            )?.textContent ?? "",
          ticked: label.querySelector("input")?.checked ?? false,
        })),
      })),
    );
    await shot("late-start-dialog.png");
    return groups;
  });
  const [checkFirst, ...others] = lateOffer;
  flow.check(
    "late: the first group asks to check it first",
    "Check these first",
    checkFirst?.heading ?? "",
  );
  flow.check(
    "late: it holds every task whose date has passed",
    LATE.passed.join(" · "),
    (checkFirst?.rows ?? []).map((row) => row.title).join(" · "),
  );
  flow.check(
    "late: it says they are added with no due date",
    true,
    (checkFirst?.says ?? "").endsWith("they are added with no due date."),
  );
  flow.check(
    "late: none of them is ticked",
    0,
    (checkFirst?.rows ?? []).filter((row) => row.ticked).length,
  );
  const otherRows = others.flatMap((group) => group.rows);
  flow.check(
    "late: they are in no other group",
    0,
    otherRows.filter((row) => LATE.passed.some((title) => title === row.title)).length,
  );
  flow.check(
    "late: every task still ahead is ticked",
    true,
    otherRows.length > 0 && otherRows.every((row) => row.ticked),
  );

  const lateApplied = await flow.step(`tick “${LATE.picked.title}” and add`, async () => {
    await starterDialog.getByRole("checkbox", { name: LATE.picked.title }).check();
    const answered = responseTo("POST", "tasks/templates/starter", lateUrl)();
    await starterDialog.getByRole("button", { name: `Add ${otherRows.length + 1} tasks` }).click();
    const status = (await answered).status();
    await expect(starterDialog).toBeHidden();
    await expect(rowOf(LATE.picked.title)).toHaveCount(1);
    return { status, row: (await rowOf(LATE.picked.title).textContent()) ?? "" };
  });
  flow.check("late: cire-api added them", 200, lateApplied.status);
  flow.check("late: its row says it has no date", true, lateApplied.row.includes("No date"));
  flow.check("late: due_at is null", "null", String(lateRow(LATE.picked)?.due_at));
  flow.check(
    "late: nothing dates it later",
    "manual",
    lateRow(LATE.picked)?.due_source ?? "missing",
  );
  flow.check(
    "late: a task still ahead keeps its date",
    daysBefore(lateDay, 90),
    lateRow(LATE.ahead)?.due_at ?? "none",
  );

  const lateAgenda = await flow.step("read What's next on the Overview", async () => {
    await toModule("Overview")();
    const agenda = page.locator(".overview-agenda");
    await expect(agenda).toContainText(LATE.ahead.title);
    await shot("late-start-overview.png");
    return (await agenda.textContent()) ?? "";
  });
  flow.check("late: What's next leaves it out", false, lateAgenda.includes(LATE.picked.title));
  flow.check("late: nothing is overdue", false, /overdue/i.test(lateAgenda));

  const lateMoved = await flow.step("move that wedding three months later", async () => {
    await toModule("Settings")();
    const field = page.getByRole("group", { name: "Wedding month" });
    const month = field.getByRole("combobox", { name: "Month", exact: true });
    await expect(month).toHaveValue(LATE.month.slice(5));
    await field
      .getByRole("combobox", { name: "Year", exact: true })
      .selectOption(LATE.laterMonth.slice(0, 4));
    await month.selectOption(LATE.laterMonth.slice(5));
    const saved = responseTo("PUT", "settings", lateUrl)();
    await page.getByRole("button", { name: "Save settings" }).click();
    const status = (await saved).status();
    await toModule("Checklist")();
    const ahead = await taskDueDate(
      page,
      LATE.ahead.title,
      daysBefore(`${LATE.laterMonth}-01`, 90),
    );
    await shot("late-start-moved.png");
    return { status, ahead, row: (await rowOf(LATE.picked.title).textContent()) ?? "" };
  });
  flow.check("late: cire-api saved the later month", 200, lateMoved.status);
  flow.check(
    "late: the checklist shows the date that followed",
    daysBefore(`${LATE.laterMonth}-01`, 90),
    lateMoved.ahead,
  );
  flow.check(
    "late: a task with a date followed the wedding",
    daysBefore(`${LATE.laterMonth}-01`, 90),
    lateRow(LATE.ahead)?.due_at ?? "none",
  );
  flow.check(
    "late: the one added undated still has no date",
    "null",
    String(lateRow(LATE.picked)?.due_at),
  );
  flow.check("late: its row still says it has no date", true, lateMoved.row.includes("No date"));

  const undecidedId = "wed_e2e_undecided";
  const undecidedUrl = `${ORIGINS.cireApi}/api/organiser/weddings/${undecidedId}/`;
  const undecidedRows = (where: string, ...params: string[]) =>
    queryOne<{ n: number }>(
      DB_FILES.cire,
      `SELECT count(*) AS n FROM tasks WHERE wedding_id = ? AND due_source = 'template' AND ${where}`,
      undecidedId,
      ...params,
    )?.n ?? -1;
  const undecided = await flow.step("add the starter to an undecided wedding", async () => {
    const now = Math.floor(suiteNow() / 1000);
    writeRow(
      DB_FILES.cire,
      "INSERT INTO weddings (id, slug, display_name, tier, tier_source, tier_granted_by, created_at, updated_at) VALUES (?, 'undecided-wedding', 'Undecided Wedding', 'gold', 'comp', 'script:e2e-seed', ?, ?)",
      undecidedId,
      now,
      now,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_e2e_undecided', ?, 'TESTUND-ASH-GG78', 'Hillside', ?, ?)",
      undecidedId,
      now,
      now,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('gst_e2e_undecided', 'fam_e2e_undecided', 'Noor', ?, ?)",
      now,
      now,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) SELECT 'whost_e2e_undecided_owner', ?, osn_profile_id, added_by_osn_profile_id, role, created_at FROM wedding_hosts WHERE wedding_id = ? AND role = 'owner'",
      undecidedId,
      weddingId,
    );
    await page.goto("about:blank");
    await page.goto(`${ORIGINS.cireHost}/#/w/${undecidedId}/checklist`);
    await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    await page.getByRole("button", { name: "Preview the starter checklist" }).click();
    const add = starterDialog.getByRole("button", { name: /^Add \d+ tasks$/ });
    await expect(add).toHaveText(`Add ${offered} tasks`);
    const addOnceMonthIs = async (month: string, says: string) => {
      writeRow(
        DB_FILES.cire,
        "UPDATE weddings SET wedding_month = nullif(?, '') WHERE id = ?",
        month,
        undecidedId,
      );
      await add.click();
      await expect(starterDialog.getByRole("alert")).toContainText(says);
      return `${await add.textContent()}, ${undecidedRows("1 = 1")} rows`;
    };
    const chosen = await addOnceMonthIs(LATE.month, "so these dates are new");
    await shot("moved-under-the-dialog.png");
    const cleared = await addOnceMonthIs("", "so these tasks have no due dates");
    const answered = responseTo("POST", "tasks/templates/starter", undecidedUrl)();
    await add.click();
    expect((await answered).status(), "starter").toBe(200);
    await expect(starterDialog).toBeHidden();
    return { chosen, cleared };
  });
  flow.check(
    "undecided: a month chosen under the dialog draws its dates and adds nothing",
    `Add ${offered - LATE.passed.length} tasks, 0 rows`,
    undecided.chosen,
  );
  flow.check(
    "undecided: that month removed again draws none and adds nothing",
    `Add ${offered} tasks, 0 rows`,
    undecided.cleared,
  );
  flow.check(
    "undecided: every task is added with no date",
    `${offered} of ${offered}`,
    `${undecidedRows("due_at IS NULL")} of ${undecidedRows("1 = 1")}`,
  );
  const firstMonth = await flow.step("choose a month five months away", async () => {
    await toModule("Settings")();
    const field = page.getByRole("group", { name: "Wedding month" });
    await field
      .getByRole("combobox", { name: "Month", exact: true })
      .selectOption(LATE.month.slice(5));
    await field
      .getByRole("combobox", { name: "Year", exact: true })
      .selectOption(LATE.month.slice(0, 4));
    const saved = responseTo("PUT", "settings", undecidedUrl)();
    await page.getByRole("button", { name: "Save settings" }).click();
    const status = (await saved).status();
    await toModule("Checklist")();
    const ahead = await taskDueDate(page, LATE.ahead.title, daysBefore(`${LATE.month}-01`, 90));
    const row = (await (await showTask(page, LATE.picked.title)).textContent()) ?? "";
    await shot("first-month-checklist.png");
    return { status, ahead, row };
  });
  flow.check("first month: cire-api saved it", 200, firstMonth.status);
  flow.check(
    "first month: no task is due before today",
    0,
    undecidedRows("due_at < ?", CLOCK_T0_ISO.slice(0, 10)),
  );
  flow.check(
    "first month: the tasks whose date had passed have none",
    LATE.passed.length,
    undecidedRows("due_at IS NULL"),
  );
  flow.check(
    "first month: a task still ahead got its date",
    1,
    undecidedRows(
      "template_item = ? AND due_at = ?",
      LATE.ahead.key,
      daysBefore(`${LATE.month}-01`, 90),
    ),
  );
  flow.check(
    "first month: the checklist shows that task's date",
    daysBefore(`${LATE.month}-01`, 90),
    firstMonth.ahead,
  );
  flow.check("first month: the row says it has no date", true, firstMonth.row.includes("No date"));
  const firstMonthAgenda = await flow.step("read that wedding's Overview", async () => {
    await toModule("Overview")();
    const agenda = page.locator(".overview-agenda");
    await expect(agenda).toContainText(LATE.ahead.title);
    await shot("first-month-overview.png");
    return (await agenda.textContent()) ?? "";
  });
  flow.check("first month: nothing is overdue", false, /overdue/i.test(firstMonthAgenda));

  const allowanceSpent: string[] = [];
  const watchAllowance = (request: Request): void => {
    const url = new URL(request.url());
    if (url.origin === ORIGINS.cireApi && SHARED_EXPORT_ALLOWANCE.test(url.pathname)) {
      allowanceSpent.push(url.pathname);
    }
  };
  page.on("request", watchAllowance);
  await refundGold(flow, page);
  await buyGold(flow, page);
  page.off("request", watchAllowance);
  flow.check(
    "upgrade: the journeys spend none of the organiser's shared export allowance",
    "",
    allowanceSpent.join(" · "),
  );
});

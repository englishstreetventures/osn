import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { CIRE_WINDOW_SIZES, DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow, queryOne } from "./fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-window-sizes");
const PORTAL = `${ORIGINS.cireHost}/#`;
const WEDDING = `/w/${CIRE_WINDOW_SIZES.weddingId}`;

/** A phone unfolded like a book, its fold down the middle of the window. */
export const UNFOLDED = { width: 951, height: 585 } as const;
const FOLDED = { width: 382, height: 580 } as const;
const HALF_A_SPLIT_SCREEN = { width: 385, height: 571 } as const;
const UNFOLDED_UPRIGHT = { width: 669, height: 867 } as const;
const SIDEWAYS = { width: 594, height: 368 } as const;
const ULTRAWIDE = { width: 3440, height: 1440 } as const;

const STANDS = [
  [ULTRAWIDE, "sidebar 28 256, page 792 1856", "brief, agenda | modules | side"],
  [
    { width: 2560, height: 1440 },
    "sidebar 28 256, page 352 1856",
    "brief, agenda | modules | side",
  ],
  [
    { width: 1920, height: 1080 },
    "sidebar 28 240, page 300 1592",
    "brief, agenda | modules | side",
  ],
  [{ width: 1440, height: 900 }, "sidebar 28 224, page 284 1128", "brief, agenda | modules, side"],
  [UNFOLDED, "sidebar 28 42, page 102 821", "brief, modules, side | agenda"],
  [UNFOLDED_UPRIGHT, "no sidebar, page 20 629", "brief, agenda | modules, side"],
  [SIDEWAYS, "sidebar 20 42, page 82 492", "brief, agenda | modules, side"],
  [FOLDED, "no sidebar, page 20 342", "brief, agenda, modules, side"],
] as const;

const SWEPT = [
  [320, 640],
  [360, 740],
  [382, 580],
  [594, 368],
  [669, 867],
  [951, 585],
  [1100, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [3440, 1440],
] as const;

const PAGES = [
  `${WEDDING}`,
  `${WEDDING}/events`,
  `${WEDDING}/events/edit`,
  `${WEDDING}/checklist`,
  `${WEDDING}/run-sheet`,
  `${WEDDING}/budget`,
  `${WEDDING}/vendors`,
  `${WEDDING}/vendors/browse`,
  `${WEDDING}/vendors/enquiries`,
  `${WEDDING}/guests`,
  `${WEDDING}/guests/edit`,
  `${WEDDING}/guests/rsvps`,
  `${WEDDING}/guests/questions`,
  `${WEDDING}/guests/answers`,
  `${WEDDING}/seating`,
  `${WEDDING}/seating/floor`,
  `${WEDDING}/invite`,
  `${WEDDING}/invite/content`,
  `${WEDDING}/invite/style`,
  `${WEDDING}/invite/codes`,
  `${WEDDING}/registry`,
  `${WEDDING}/registry/gifts`,
  `${WEDDING}/registry/settings`,
  `${WEDDING}/settings`,
  `${WEDDING}/settings/hosts`,
  `${WEDDING}/settings/export`,
  "/weddings",
  "/security",
] as const;

const settled = (page: Page, frames = 2) =>
  page.evaluate(
    (count) =>
      new Promise<void>((done) => {
        const next = (left: number) =>
          requestAnimationFrame(() => (left > 1 ? next(left - 1) : done()));
        next(count);
      }),
    frames,
  );

// WARNING: the shell puts the field in hand back on screen four frames after a resize; two frames measure too soon.
const RESIZE_FRAMES = 8;

// WARNING: a `goto` that changes only the hash returns with the last page still up; wait for this mark.
function landed(page: Page, path: string) {
  if (path === "/security") return page.getByRole("heading", { name: "Your devices & passkeys" });
  if (path === "/weddings") return page.getByText("Open dashboard").first();
  const [module = "overview", sub] = path.replace(WEDDING, "").split("/").filter(Boolean);
  const tab = sub ? `[aria-labelledby="subtab-${module}-${sub}"]` : "";
  return page.locator(`#subpanel-${module}${tab}`);
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${PORTAL}${path}`);
  await page.evaluate(() => {
    document.documentElement.style.scrollbarGutter = "auto";
  });
  await expect(landed(page, path)).toBeVisible();
  await expect(
    page.locator('main[aria-busy="true"], main [aria-busy="true"], main [data-skeleton-outline]'),
    `${path}: still loading`,
  ).toHaveCount(0, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await settled(page);
}

async function resize(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize({ width: size.width, height: size.height });
  await settled(page, RESIZE_FRAMES);
}

const stands = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const at = (el: Element) => {
      const box = el.getBoundingClientRect();
      return `${Math.round(box.left)} ${Math.round(box.width)}`;
    };
    const rail = document.querySelector<HTMLElement>("[data-rail]")!;
    const panel = document.querySelector('[class*="@container/panel"]')!;
    return `${rail.offsetWidth === 0 ? "no sidebar" : `sidebar ${at(rail)}`}, page ${at(panel)}`;
  });

const overviewOrder = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const columns = new Map<number, { name: string; top: number }[]>();
    for (const name of ["brief", "agenda", "modules", "side"]) {
      const box = document.querySelector(`main .overview-${name}`)!.getBoundingClientRect();
      const left = Math.round(box.left);
      const column = columns.get(left) ?? [];
      column.push({ name: box.height > 0 ? name : `${name} (not drawn)`, top: box.top });
      columns.set(left, column);
    }
    return [...columns]
      .toSorted(([a], [b]) => a - b)
      .map(([, column]) =>
        column
          .toSorted((a, b) => a.top - b.top)
          .map(({ name }) => name)
          .join(", "),
      )
      .join(" | ");
  });

const measures = (page: Page): Promise<string> =>
  page.locator("main .page-measure").evaluateAll((els) =>
    els
      .map((el) => el.getBoundingClientRect())
      .map((box) => `${Math.round(box.left)} ${Math.round(box.width)}`)
      .join("; "),
  );

const acrossTheFold = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const middle = innerWidth / 2;
    const parts = document.querySelectorAll<HTMLElement>(
      "header a, header button, .overview-body > :not(.overview-rest), .overview-rest > *, .bench > *",
    );
    const boxes = [...parts]
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 1 && box.height > 1);
    const crossing = boxes
      .filter(({ box }) => box.left < middle && box.right > middle)
      .map(({ el }) => el.getAttribute("aria-label") ?? el.className);
    if (crossing.length > 0) return crossing.join("; ");
    const inPage = boxes.filter(({ el }) => el.closest("main"));
    const sides = [
      inPage.some(({ box }) => box.right <= middle) ? "left" : "",
      inPage.some(({ box }) => box.left >= middle) ? "right" : "",
    ];
    return `nothing; cards on the ${sides.filter(Boolean).join(" and ")}`;
  });

const LATE_IN_VIEW = [FOLDED, HALF_A_SPLIT_SCREEN, SIDEWAYS] as const;

const lateInView = (page: Page): Promise<string> =>
  page.evaluate((titles) => {
    if (scrollY !== 0) return `scrolled by ${scrollY}px`;
    const bar = document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect();
    const foot = bar && bar.height > 0 ? bar.top : innerHeight;
    const rows = [...document.querySelectorAll("main .overview-agenda li")];
    return titles
      .filter((title) =>
        rows.some((row) => {
          const box = row.getBoundingClientRect();
          return row.textContent!.includes(title) && box.top >= 0 && box.bottom <= foot;
        }),
      )
      .join("; ");
  }, CIRE_WINDOW_SIZES.lateTasks);

const COLUMN = "Reply counts and details";

const SPLIT = [
  ["checklist", "the Checklist"],
  ["budget", "Budget"],
  ["guests/rsvps", "RSVPs"],
  ["registry", "Registry"],
  ["settings", "Settings"],
  ["settings/hosts", "Co-hosts"],
  ["settings/export", "Export"],
] as const;

const glance = (page: Page): Promise<string> =>
  page.getByRole("complementary", { name: COLUMN }).evaluate((column) => {
    const words = (el: Element) => (el as HTMLElement).innerText.replaceAll(/\s+/g, " ").trim();
    const figures = [...column.querySelectorAll("dl > div")].map(
      (row) => `${words(row.querySelector("dt")!)} ${words(row.querySelector("dd")!)}`,
    );
    const leftOut = /\S+ guests?'s? needs are not listed/.exec(words(column));
    return [...figures, ...[...column.querySelectorAll("li")].map(words), leftOut?.[0]].join("; ");
  });

const held = (typedIn: Locator): Promise<string> =>
  typedIn.evaluate((el) => {
    const field = el as HTMLInputElement | HTMLTextAreaElement;
    const box = field.getBoundingClientRect();
    const bar = document.querySelector("[data-view-bar]")!.getBoundingClientRect();
    const tabs = document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect();
    const foot = tabs && tabs.height > 0 ? tabs.top : innerHeight;
    return [
      `${field.value} at ${field.selectionStart}`,
      document.activeElement === field ? "focused" : "not focused",
      box.top >= bar.bottom - 1 && box.bottom <= foot + 1 ? "in view" : "out of view",
      field.closest("[data-bench-side]") ? "in the side column" : "in the list's place",
    ].join(", ");
  });

const standAcross = (list: Locator, card: string, names: readonly string[]): Promise<string> =>
  list.evaluate(
    (el, { card: selector, names: known }) => {
      const frame = el.getBoundingClientRect();
      const middle = frame.left + frame.width / 2;
      const tops: number[] = [];
      return [...el.querySelectorAll(selector)]
        .map((one) => {
          const box = one.getBoundingClientRect();
          const top = Math.round(box.top);
          if (!tops.includes(top)) tops.push(top);
          const name = known.find((each) => one.textContent!.includes(each)) ?? "unknown";
          const side =
            box.right <= middle + 1 ? "left" : box.left >= middle - 1 ? "right" : "across both";
          return `${name} ${side} of row ${tops.indexOf(top) + 1}`;
        })
        .join("; ");
    },
    { card, names },
  );

const householdsStand = (page: Page): Promise<string> =>
  standAcross(page.locator("[data-household-list]"), "[data-household]", [
    "Casement",
    "Dormer",
    "Windowpane",
  ]);

const columnStands = (page: Page, name: string): Promise<string> =>
  page.getByRole("complementary", { name, exact: true }).evaluate((side) => {
    const column = side.getBoundingClientRect();
    const main = side.previousElementSibling!.getBoundingClientRect();
    if (column.left >= main.right) return "beside";
    return column.top >= main.bottom ? "below" : "over";
  });

const past = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/**
 * The host portal at the sizes it is laid out for: where the sidebar and the
 * page stand, what the fold of an unfolded phone runs through, that a resize
 * keeps what is being typed, what stands beside the guests on RSVPs, where
 * Households and the gift list go two across, where the pages that are forms
 * show their column, and that no page is wider than its window. Every
 * page is laid out with a scrollbar drawn over it, so a size here is the same
 * on Linux, whose scrollbar takes 15px, as on a phone or a Mac.
 */
export async function windowSizeSteps(flow: Flow, page: Page): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const shoot = (name: string) =>
    page.screenshot({ path: resolve(SHOTS, `${name}.png`), animations: "disabled" });

  const places = await flow.step(
    "window sizes: the sidebar and the page at each size",
    async () => {
      await resize(page, STANDS[0][0]);
      await open(page, WEDDING);
      const found: { stand: string; order: string }[] = [];
      for (const [size] of STANDS) {
        await resize(page, size);
        found.push({ stand: await stands(page), order: await overviewOrder(page) });
        await shoot(`overview-${size.width}x${size.height}`);
      }
      return found;
    },
  );
  STANDS.forEach(([size, stand, order], i) => {
    const at = `${size.width}x${size.height}`;
    flow.check(`${at}: where they stand`, stand, places[i]!.stand);
    flow.check(`${at}: the order of the Overview`, order, places[i]!.order);
  });

  const late = await flow.step("window sizes: what is late before any scroll", async () => {
    const seen: string[] = [];
    for (const size of LATE_IN_VIEW) {
      await resize(page, size);
      await open(page, WEDDING);
      seen.push(await lateInView(page));
    }
    return seen;
  });
  LATE_IN_VIEW.forEach((size, i) => {
    flow.check(
      `${size.width}x${size.height}: late tasks in view before any scroll`,
      CIRE_WINDOW_SIZES.lateTasks.join("; "),
      late[i]!,
    );
  });

  const wide = await flow.step("window sizes: Seating and the pages alone, 3440px", async () => {
    await resize(page, ULTRAWIDE);
    await open(page, `${WEDDING}/seating`);
    const seating = await stands(page);
    await shoot("seating-3440x1440");
    await open(page, "/weddings");
    const list = await measures(page);
    await shoot("weddings-3440x1440");
    await open(page, "/security");
    const security = await measures(page);
    return { seating, list, security };
  });
  flow.check("3440x1440: Seating fills the window", "sidebar 28 256, page 316 3096", wide.seating);
  flow.check("3440x1440: the wedding list stands where a page does", "792 1856", wide.list);
  flow.check("3440x1440: Security stands where a page does", "792 1856", wide.security);

  const folds = await flow.step("window sizes: what crosses an unfolded phone's fold", async () => {
    await resize(page, UNFOLDED);
    await open(page, WEDDING);
    await expect(page.getByRole("banner")).toContainText(CIRE_WINDOW_SIZES.weddingName);
    const overview = await acrossTheFold(page);
    await shoot("fold-overview-951x585");
    const split = async (path: (typeof SPLIT)[number][0]) => {
      await open(page, `${WEDDING}/${path}`);
      await expect(page.locator(".bench")).toBeVisible();
      await expect(page.getByRole("banner")).toContainText(CIRE_WINDOW_SIZES.weddingName);
      const crossing = await acrossTheFold(page);
      await shoot(`fold-${path.replaceAll("/", "-")}-951x585`);
      return crossing;
    };
    const pages: string[] = [];
    for (const [path] of SPLIT) pages.push(await split(path));
    return { overview, pages };
  });
  const CLEAR = "nothing; cards on the left and right";
  flow.check("951x585: what crosses the fold on the Overview", CLEAR, folds.overview);
  SPLIT.forEach(([, name], i) => {
    flow.check(`951x585: what crosses the fold on ${name}`, CLEAR, folds.pages[i]!);
  });

  const typed = await flow.step("window sizes: unfold and fold while typing", async () => {
    await resize(page, FOLDED);
    await open(page, `${WEDDING}/settings`);
    const field = page.getByLabel("Wedding name", { exact: true });
    const was = await field.inputValue();
    await field.fill("Half a name");
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
    await resize(page, UNFOLDED);
    await expect(page.locator("[data-rail]")).toBeVisible();
    const sideways = await held(field);
    await resize(page, UNFOLDED_UPRIGHT);
    await expect(page.locator("[data-rail]")).toBeHidden();
    const upright = await held(field);
    await resize(page, FOLDED);
    const folded = await held(field);
    await field.fill(was);
    return { sideways, upright, folded };
  });
  const HELD = "Half a name at 4, focused, in view, in the list's place";
  flow.check("382 to 951, tab bar to sidebar: the name being typed", HELD, typed.sideways);
  flow.check("951 to 669, sidebar to tab bar: the name being typed", HELD, typed.upright);
  flow.check("669 back to 382: the name being typed", HELD, typed.folded);

  const reply = await flow.step(
    "window sizes: unfold and fold half way through a reply",
    async () => {
      await resize(page, FOLDED);
      await open(page, `${WEDDING}/guests/rsvps`);
      await page.getByRole("button", { name: "Edit reply for Ada Windowpane" }).click();
      const field = page.getByLabel("Anything else", { exact: true });
      await field.fill("No coriander");
      await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
      const column = page.getByRole("complementary", { name: COLUMN });
      await resize(page, UNFOLDED);
      await expect(column).toBeVisible();
      const sideways = await held(field);
      await shoot("reply-beside-951x585");
      await resize(page, UNFOLDED_UPRIGHT);
      await expect(column).toBeHidden();
      const upright = await held(field);
      await shoot("reply-in-row-669x867");
      await resize(page, UNFOLDED);
      await expect(column).toBeVisible();
      await resize(page, FOLDED);
      await expect(column).toBeHidden();
      const folded = await held(field);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      return { sideways, upright, folded };
    },
  );
  const TYPED = "No coriander at 4, focused, in view";
  flow.check("382 to 951: the reply being typed", `${TYPED}, in the side column`, reply.sideways);
  flow.check("951 to 669: the reply being typed", `${TYPED}, in the list's place`, reply.upright);
  flow.check("951 to 382: the reply being typed", `${TYPED}, in the list's place`, reply.folded);

  const forms = await flow.step(
    "window sizes: unfold and fold while typing in a form page",
    async () => {
      const fields = [
        ["settings/hosts", () => page.getByRole("combobox", { name: "Musubi handle" }), "half_a"],
        ["registry", () => page.getByLabel("Gift", { exact: true }), "Half a teapot"],
        ["invite/content", () => page.getByLabel("Couple title", { exact: true }), "Half & half"],
      ] as const;
      const found: { sideways: string; upright: string; folded: string }[] = [];
      for (const [path, find, words] of fields) {
        await resize(page, FOLDED);
        await open(page, `${WEDDING}/${path}`);
        if (path === "registry") await page.getByRole("button", { name: "Add a gift" }).click();
        const field = find();
        await field.fill(words);
        await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
        await resize(page, UNFOLDED);
        await expect(page.locator("[data-rail]")).toBeVisible();
        const sideways = await held(field);
        await shoot(`typing-${path.replaceAll("/", "-")}-951x585`);
        await resize(page, UNFOLDED_UPRIGHT);
        await expect(page.locator("[data-rail]")).toBeHidden();
        const upright = await held(field);
        await resize(page, FOLDED);
        const folded = await held(field);
        await shoot(`typing-${path.replaceAll("/", "-")}-382x580`);
        await field.fill("");
        found.push({ sideways, upright, folded });
      }
      return found;
    },
  );
  for (const [i, [name, words, beside]] of (
    [
      ["the handle on Co-hosts", "half_a", false],
      ["a gift's name", "Half a teapot", true],
      ["the couple's title on the invite", "Half & half", false],
    ] as const
  ).entries()) {
    const kept = `${words} at 4, focused, in view`;
    const place = beside ? "in the side column" : "in the list's place";
    flow.check(`382 to 951: ${name}, half typed`, `${kept}, ${place}`, forms[i]!.sideways);
    flow.check(
      `951 to 669: ${name}, half typed`,
      `${kept}, in the list's place`,
      forms[i]!.upright,
    );
    flow.check(`669 to 382: ${name}, half typed`, `${kept}, in the list's place`, forms[i]!.folded);
  }

  const counted = await flow.step("window sizes: save a reply beside the guests", async () => {
    await resize(page, { width: 1440, height: 900 });
    await open(page, `${WEDDING}/guests/rsvps`);
    const tables = await page.getByRole("tabpanel").getByRole("table").count();
    const before = await glance(page);
    await shoot("rsvps-1440x900");
    await page.getByRole("button", { name: "Edit reply for Cy Casement" }).click();
    await page.getByLabel("Status", { exact: true }).selectOption("maybe");
    await shoot("reply-beside-1440x900");
    const save = page.getByRole("button", { name: "Save reply" });
    await save.click();
    await expect(save).toBeHidden();
    const after = await glance(page);
    const row = queryOne<{ status: string }>(
      DB_FILES.cire,
      "SELECT status FROM rsvps WHERE guest_id = 'gst_e2e_sizes_cy' AND event_id = 'evt_e2e_sizes_ceremony'",
    );
    return { tables, before, after, onFile: row?.status ?? "none" };
  });
  const DOT = `Dot Casement ${CIRE_WINDOW_SIZES.note}`;
  const LEFT_OUT = "One guest's needs are not listed";
  flow.check("1440x900: the guests stand in a table", 1, counted.tables);
  flow.check(
    "1440x900: the counts, what the caterer needs, the note, and the need no consent covers",
    `Attending 3; Declined 1; Maybe 0; No reply 2; Vegetarian 1; No alcohol 1; Nuts 1; ${DOT}; ${LEFT_OUT}`,
    counted.before,
  );
  flow.check(
    "1440x900: they count a reply as it is saved",
    `Attending 2; Declined 1; Maybe 1; No reply 2; Nuts 1; ${DOT}; ${LEFT_OUT}`,
    counted.after,
  );
  flow.check("1440x900: the reply on file once it is saved", "maybe", counted.onFile);

  const households = await flow.step("window sizes: Households two across", async () => {
    await resize(page, { width: 1920, height: 1080 });
    await open(page, `${WEDDING}/guests`);
    const across = await householdsStand(page);
    await shoot("households-1920x1080");
    await resize(page, { width: 1440, height: 900 });
    const down = await householdsStand(page);
    return { across, down };
  });
  flow.check(
    "1920x1080: Households, across and then down",
    "Casement left of row 1; Dormer right of row 1; Windowpane left of row 2",
    households.across,
  );
  flow.check(
    "1440x900: Households, one across",
    "Casement across both of row 1; Dormer across both of row 2; Windowpane across both of row 3",
    households.down,
  );

  const wideForms = await flow.step("window sizes: the form pages, 1920px and 669px", async () => {
    const DESKTOP = { width: 1920, height: 1080 };
    const columns: string[] = [];
    for (const [path, name] of [
      ["settings", "What guests see, people and plan"],
      ["settings/hosts", "What each role can do"],
      ["settings/export", "What's in the download"],
    ] as const) {
      await resize(page, DESKTOP);
      await open(page, `${WEDDING}/${path}`);
      const wideStand = await columnStands(page, name);
      await shoot(`${path.replaceAll("/", "-")}-1920x1080`);
      await resize(page, UNFOLDED_UPRIGHT);
      columns.push(`${wideStand}, then ${await columnStands(page, name)}`);
    }
    await resize(page, DESKTOP);
    await open(page, `${WEDDING}/registry`);
    const gifts = await standAcross(
      page.getByTestId("registry-items"),
      ":scope > li",
      CIRE_WINDOW_SIZES.gifts,
    );
    await shoot("registry-1920x1080");
    await open(page, `${WEDDING}/invite`);
    const previews = await page
      .getByRole("figure", { name: /^Invite preview/ })
      .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")).join("; "));
    await shoot("invite-1920x1080");
    return { columns, gifts, previews };
  });
  ["Settings", "Co-hosts", "Export"].forEach((name, i) => {
    flow.check(
      `1920 then 669: where the column stands on ${name}`,
      "beside, then below",
      wideForms.columns[i]!,
    );
  });
  flow.check(
    "1920x1080: the gifts, across and then down",
    "Copper pan left of row 1; Kettle right of row 1; Picnic blanket left of row 2",
    wideForms.gifts,
  );
  flow.check(
    "1920x1080: the invite's previews",
    "Invite preview, desktop; Invite preview, phone",
    wideForms.previews,
  );

  const swept = await flow.step("window sizes: no page wider than its window", async () => {
    const wider: string[] = [];
    await page.addStyleTag({ content: "html, body { overflow-x: visible !important; }" });
    for (const path of PAGES) {
      await open(page, path);
      for (const [width, height] of SWEPT) {
        await resize(page, { width, height });
        const by = await past(page);
        if (by > 0) wider.push(`${path.replace(WEDDING, "") || "/"} at ${width} by ${by}px`);
      }
    }
    const planted = await page.evaluate(() => {
      const box = document.createElement("div");
      box.style.width = `${innerWidth + 100}px`;
      box.style.height = "1px";
      document.querySelector("main")!.append(box);
      const by = document.documentElement.scrollWidth - innerWidth;
      box.remove();
      return by > 0;
    });
    return { wider: wider.join("; "), planted };
  });
  flow.check("pages wider than their window, 320 to 3440px", "", swept.wider);
  flow.check("a box planted 100px too wide is seen", true, swept.planted);
}

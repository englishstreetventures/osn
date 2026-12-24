import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import { CIRE_GUEST, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow } from "./fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-window-sizes");
const PORTAL = `${ORIGINS.cireHost}/#`;
const WEDDING = `/w/${CIRE_GUEST.weddingId}`;

/** A phone unfolded like a book, its fold down the middle of the window. */
export const UNFOLDED = { width: 951, height: 585 } as const;
const FOLDED = { width: 382, height: 580 } as const;
const UNFOLDED_UPRIGHT = { width: 669, height: 867 } as const;
const SIDEWAYS = { width: 594, height: 368 } as const;
const ULTRAWIDE = { width: 3440, height: 1440 } as const;

const STANDS = [
  [ULTRAWIDE, "sidebar 28 256, page 792 1856"],
  [{ width: 2560, height: 1440 }, "sidebar 28 256, page 352 1856"],
  [{ width: 1920, height: 1080 }, "sidebar 28 240, page 300 1592"],
  [{ width: 1440, height: 900 }, "sidebar 28 224, page 284 1128"],
  [UNFOLDED, "sidebar 28 42, page 102 821"],
  [UNFOLDED_UPRIGHT, "no sidebar, page 20 629"],
  [SIDEWAYS, "sidebar 20 42, page 82 492"],
  [FOLDED, "no sidebar, page 20 342"],
] as const;

const SWEPT = [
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
  `${WEDDING}/seating`,
  `${WEDDING}/seating/floor`,
  `${WEDDING}/invite`,
  `${WEDDING}/invite/content`,
  `${WEDDING}/registry`,
  `${WEDDING}/registry/settings`,
  `${WEDDING}/settings`,
  `${WEDDING}/settings/hosts`,
  "/weddings",
  "/security",
] as const;

const LONG_NAME = "Alexandrina Featherstonehaugh & Maximilian Wolfeschlegelstein";

const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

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
  await settled(page);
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

const acrossTheFold = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const middle = innerWidth / 2;
    const parts = document.querySelectorAll<HTMLElement>(
      "header a, header button, .overview-body > *, .bench > *",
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

const past = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/**
 * The host portal at the sizes it is laid out for: where the sidebar and the
 * page stand, what the fold of an unfolded phone runs through, that a resize
 * keeps what is being typed, and that no page is wider than its window.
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
      const found: string[] = [];
      for (const [size] of STANDS) {
        await resize(page, size);
        found.push(await stands(page));
        await shoot(`overview-${size.width}x${size.height}`);
      }
      return found;
    },
  );
  STANDS.forEach(([size, expected], i) =>
    flow.check(`${size.width}x${size.height}: where they stand`, expected, places[i]!),
  );

  const wide = await flow.step("window sizes: Seating and the wedding list, 3440px", async () => {
    await resize(page, ULTRAWIDE);
    await open(page, `${WEDDING}/seating`);
    const seating = await stands(page);
    await shoot("seating-3440x1440");
    await open(page, "/weddings");
    const list = await page.locator("main .page-measure").evaluateAll((els) =>
      els
        .map((el) => el.getBoundingClientRect())
        .map((box) => `${Math.round(box.left)} ${Math.round(box.width)}`)
        .join("; "),
    );
    await shoot("weddings-3440x1440");
    return { seating, list };
  });
  flow.check("3440x1440: Seating fills the window", "sidebar 28 256, page 316 3096", wide.seating);
  flow.check("3440x1440: the wedding list stands where a page does", "792 1856", wide.list);

  const folds = await flow.step("window sizes: what crosses an unfolded phone's fold", async () => {
    await resize(page, UNFOLDED);
    await open(page, WEDDING);
    await page
      .locator("header button[aria-haspopup]")
      .first()
      .evaluate((el, name) => {
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          if (texts.currentNode.textContent!.trim() === "") continue;
          texts.currentNode.textContent = name;
          return;
        }
        throw new Error("the wedding switcher shows no name");
      }, LONG_NAME);
    await settled(page);
    await expect(page.locator("header")).toContainText(LONG_NAME);
    const overview = await acrossTheFold(page);
    await shoot("fold-overview-951x585");
    await open(page, `${WEDDING}/budget`);
    await expect(page.locator(".bench")).toBeVisible();
    const budget = await acrossTheFold(page);
    await shoot("fold-budget-951x585");
    return { overview, budget };
  });
  const CLEAR = "nothing; cards on the left and right";
  flow.check("951x585: what crosses the fold on the Overview", CLEAR, folds.overview);
  flow.check("951x585: what crosses the fold on Budget", CLEAR, folds.budget);

  const typed = await flow.step("window sizes: unfold and fold while typing", async () => {
    await resize(page, FOLDED);
    await open(page, `${WEDDING}/settings`);
    const field = page.getByLabel("Wedding name", { exact: true });
    const was = await field.inputValue();
    await field.fill("Half a name");
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
    const held = () =>
      field.evaluate(
        (el: HTMLInputElement) =>
          `${el.value} at ${el.selectionStart}, ${document.activeElement === el ? "focused" : "not focused"}`,
      );
    await resize(page, UNFOLDED_UPRIGHT);
    const unfolded = await held();
    await resize(page, FOLDED);
    const folded = await held();
    await field.fill(was);
    return { unfolded, folded };
  });
  const HELD = "Half a name at 4, focused";
  flow.check("382 to 669: the name being typed", HELD, typed.unfolded);
  flow.check("669 back to 382: the name being typed", HELD, typed.folded);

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
  flow.check("pages wider than their window, 360 to 3440px", "", swept.wider);
  flow.check("a box planted 100px too wide is seen", true, swept.planted);

  await flow.step("window sizes: back to the suite's window", async () => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
  });
}

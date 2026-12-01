/**
 * Musubi's base styles, measured and pictured: the ink a resting label takes,
 * the hairline a bare `border` draws and the ink edge a bare field keeps, the
 * colour fade that leaves the focus ring out, the house focus outline (inset
 * where a box would clip it), the 8px corner a text field's edge sits on, the
 * theme menu's radio rows and their 8px corner, the bar that marks the
 * current bottom-bar tab, every button and link in the shell and Settings
 * 40px tall on a phone, and the legal pages' head and prose, and
 * (`musubiNotice`) the notices the shell draws. Each rule lives in
 * `musubi/social/src/App.css` or one shared shell part and reaches many
 * screens at once, so a lost rule shows here before it shows on any one of
 * them.
 *
 * `musubi-passkey` calls it while signed in, after its own `POST /token`
 * check, so it spends no sign-in of its own (`tests/flows.test.ts` counts
 * them). Every check reads computed style against a probe painted with the
 * token itself, or wearing the class itself, as `cire-surfaces.ts` does, so a
 * token that resolves elsewhere fails it. Each view is shot into
 * `screenshots/musubi-surfaces/`.
 *
 * The exports after it check the call sites that draw from shared parts, from
 * the flows that already reach them: `musubi-org-detail` the organisation
 * dialogs (their plain `Field` labels among them), list rows, roster, a search
 * result, the row actions' phone height and `/authorize`'s dead end;
 * `musubi-passkey` the create-account and sign-in dialogs' fields and
 * standalone link, a busy button, Discover's empty note, the authenticator
 * setup's span labels, the signed-out note, `/authorize`'s link inside a
 * sentence, the first-party consent screen's mark and chosen profile, and the
 * third-party consent screen's chip and scope rows. Each puts back the
 * viewport, scheme and motion preference it found.
 */

import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page, Response } from "@playwright/test";

import { ORIGINS, REPO_ROOT, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow } from "./fixtures";
import { menuSeparator } from "./menu-separator";
import { type HeldFrame, holdOverlay } from "./overlay-frames";

const SHOTS = resolve(SCREENSHOT_DIR, "musubi-surfaces");
const PHONE = { width: 390, height: 844 } as const;
const DESKTOP = { width: 1440, height: 900 } as const;
const WIDTHS = [PHONE, DESKTOP] as const;
/**
 * Where every `/authorize` screen is shot: the narrowest phone, the width at
 * which the layout's one breakpoint flips, and a desktop.
 */
const AUTHORIZE_WIDTHS = [
  { width: 320, height: 640 },
  { width: 768, height: 1024 },
  DESKTOP,
] as const;

/**
 * The tab title of each `/authorize` screen the flows reach, and of osn-api's
 * error page, which stands in for it. Each screen names itself, so no two are
 * the same.
 */
export const AUTHORIZE_TITLES = {
  signIn: "Sign in · Musubi",
  signUp: "Create your account · Musubi",
  account: "Choose an account · Musubi",
  picker: "Choose a profile · Musubi",
  consent: "Review access · Musubi",
  deletion: "Your account is set to be deleted · Musubi",
  ended: "Request ended · Musubi",
  errorPage: "Can't complete sign-in · Musubi",
} as const;
const SCHEMES = ["light", "dark"] as const;
type Scheme = (typeof SCHEMES)[number];

/** Tailwind's `transition-colors` with the outline left out: the house fade. */
const HOUSE_FADE = "color, background-color, border-color, text-decoration-color";

/** The app follows the system scheme live (`src/lib/theme.ts`); wait for `.dark` to follow. */
async function scheme(page: Page, colorScheme: Scheme): Promise<void> {
  await page.emulateMedia({ colorScheme });
  await page.waitForFunction(
    (dark) => document.documentElement.classList.contains("dark") === dark,
    colorScheme === "dark",
  );
}

/**
 * One width and scheme, with the rail or the bottom bar that width mounts —
 * or, on `/authorize`, which runs with no shell, none.
 */
async function at(
  page: Page,
  size: { width: number; height: number },
  colorScheme: Scheme,
  bare = false,
) {
  await page.setViewportSize(size);
  await scheme(page, colorScheme);
  if (!bare) await expect(size.width >= 768 ? rail(page) : primaryBar(page)).toBeVisible();
  // A scheme change fades every `transition-ui-colors` row; a read or a shot
  // taken mid-fade sees the colour between the two themes.
  await animationsSettled(page);
}

/**
 * Waits out every animation on the page that ends, but three: a loop (a
 * loading pulse), which never ends; the fill behind `CheckEmailView`'s "Resend
 * in …s", which ends only with the wait, 30 or 120 seconds, so a flow on the
 * "Check your email" screen never stalls here; and the fade under a dialog's
 * title, which runs on the dialog's scroll rather than on time and ends only
 * when the dialog is scrolled.
 */
async function animationsSettled(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.timeline instanceof DocumentTimeline)
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .filter((a) => {
          const target = (a.effect as KeyframeEffect | null)?.target;
          return !target?.closest("button")?.textContent?.startsWith("Resend in");
        })
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

// By selector, not role: a modal menu or dialog hides the rest of the page from
// the accessibility tree, and `at()` still has to find the shell behind it.
const primaryBar = (page: Page) => page.locator('nav[aria-label="Primary"]');
const rail = (page: Page) => page.locator("aside");

/**
 * Whether a dialog's title sits alone in its header and centred in the
 * dialog: `text-align: center`, no button beside it, and its text's middle
 * within 1px of the dialog's. One boolean, so a rerun reads the same.
 */
async function titleCentred(dialog: Locator, title: Locator): Promise<boolean> {
  const [dialogBox, centred] = await Promise.all([
    dialog.boundingBox(),
    title.evaluate((el) => ({
      align: getComputedStyle(el).textAlign,
      buttons: el.parentElement?.querySelectorAll("button").length ?? -1,
      // The words' own box, line boxes and all, not the title element's.
      box: (() => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rect = range.getBoundingClientRect();
        return { left: rect.left, width: rect.width };
      })(),
    })),
  ]);
  return (
    dialogBox !== null &&
    centred.align === "center" &&
    centred.buttons === 0 &&
    Math.abs(centred.box.left + centred.box.width / 2 - (dialogBox.x + dialogBox.width / 2)) <= 1
  );
}

/**
 * A dialog's title row at rest, as `@shared/ui`'s `DialogHeader` draws it: it
 * sticks to the top of the panel, draws no line under it (its 1px edge is
 * clear), and the fade under it is not drawn while nothing has scrolled under
 * it. One string, `<position> <edge colour> <fade opacity>`, so a rerun reads
 * the same.
 */
function titleRowAtRest(title: Locator): Promise<string> {
  return title.evaluate((el) => {
    const header = el.parentElement!;
    const style = getComputedStyle(header);
    const fade = getComputedStyle(header, "::after").opacity;
    return `${style.position} ${style.borderBottomColor} ${fade}`;
  });
}

/** The names of the buttons in the footer `cancel` sits in, in order, joined by " | ". */
function footerRow(cancel: Locator): Promise<string> {
  return cancel.evaluate((el) =>
    [...(el.parentElement?.querySelectorAll("button") ?? [])]
      .map((b) => (b.textContent ?? "").trim())
      .join(" | "),
  );
}

/** One computed property of `target`. */
function computed(target: Locator, property: string): Promise<string> {
  return target.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);
}

/** `value` resolved by the browser as a colour, on a probe beside `target`. */
function painted(target: Locator, value: string): Promise<string> {
  return target.evaluate((el, colour) => {
    const probe = document.createElement("span");
    probe.style.color = colour;
    el.parentElement!.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, value);
}

/**
 * The value `property` takes on a probe that wears `classes` beside `target`,
 * so the probe sits in the same scope and the class decides it.
 */
function probed(target: Locator, classes: string, property: string): Promise<string> {
  return target.evaluate(
    (el, [cls, prop]) => {
      const probe = document.createElement("span");
      probe.className = cls!;
      el.parentElement!.append(probe);
      const value = getComputedStyle(probe).getPropertyValue(prop!);
      probe.remove();
      return value;
    },
    [classes, property] as const,
  );
}

/** Font size and weight, in one string: "14px 500", read from one element in one pass. */
function type(target: Locator): Promise<string> {
  return target.evaluate((el) => {
    const style = getComputedStyle(el);
    return `${style.fontSize} ${style.fontWeight}`;
  });
}

/** Font size and weight a probe wearing `classes` takes beside `target`. */
async function probedType(target: Locator, classes: string): Promise<string> {
  return `${await probed(target, classes, "font-size")} ${await probed(target, classes, "font-weight")}`;
}

/** Padding on all four sides, in one string. */
async function padding(target: Locator): Promise<string> {
  const sides = ["top", "right", "bottom", "left"] as const;
  const read = await Promise.all(sides.map((side) => computed(target, `padding-${side}`)));
  return read.join(" ");
}

/** Waits out `target`'s running transitions, so a read is of the settled colour. */
async function settled(target: Locator): Promise<void> {
  await target.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
}

/** Outline style, width and offset, in one string. */
async function outline(target: Locator): Promise<string> {
  const [style, width, offset] = await Promise.all([
    computed(target, "outline-style"),
    computed(target, "outline-width"),
    computed(target, "outline-offset"),
  ]);
  return `${style} ${width} ${offset}`;
}

/**
 * An overlay's held frame, read as Musubi's fade with no scale: no transform
 * on it, and opacity 0 as it starts to open or part-faded half-way out
 * (DESIGN.md §Motion).
 */
function fadesOnly(flow: Flow, what: string, run: "open" | "close", frame: HeldFrame): void {
  const when = run === "open" ? "as it opens" : "half-way out";
  flow.check(`${what}: no transform ${when}`, true, frame.identity);
  if (run === "open") flow.check(`${what}: opacity 0 as it opens`, 0, frame.opacity);
  else flow.check(`${what}: part-faded half-way out`, true, frame.opacity > 0 && frame.opacity < 1);
}

/**
 * A sheet's held frame, read as its slide below `md` (DESIGN.md §Motion): at
 * full opacity and unscaled throughout, its own height below the bottom edge
 * as it starts to open, part-way down half-way out.
 */
function slides(flow: Flow, what: string, run: "open" | "close", frame: HeldFrame): void {
  const when = run === "open" ? "as it opens" : "half-way out";
  flow.check(`${what}: unscaled ${when}`, 1, frame.scale);
  flow.check(`${what}: full opacity ${when}`, 1, frame.opacity);
  if (run === "open") {
    flow.check(
      `${what}: its own height below the edge as it opens`,
      true,
      Math.abs(frame.shiftY - frame.height) <= 1,
    );
  } else {
    flow.check(
      `${what}: part-way down half-way out`,
      true,
      frame.shiftY > 0 && frame.shiftY < frame.height,
    );
  }
}

/** Focus `before` from script, then Tab to `target`, as a keyboard user arrives. */
async function tabTo(page: Page, before: Locator, target: Locator): Promise<void> {
  await before.focus();
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
  expect(await target.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
}

/** Shoots the view at `size` × `colorScheme`, after `settle`. */
async function shoot(
  page: Page,
  view: string,
  settle: () => Promise<void>,
  options: {
    widths?: readonly { width: number; height: number }[];
    whole?: boolean;
    bare?: boolean;
  } = {},
): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  for (const size of options.widths ?? WIDTHS) {
    for (const colorScheme of SCHEMES) {
      await at(page, size, colorScheme, options.bare);
      await settle();
      if (options.whole) {
        // The page scrolls inside the app's column, not the document, so a
        // full-page shot would stop at the viewport. Grow the viewport to the
        // column's whole height instead.
        const extra = await page.evaluate(() => {
          const column = document.querySelector("article")!.closest(".overflow-y-auto")!;
          return column.scrollHeight - column.clientHeight;
        });
        await page.setViewportSize({ width: size.width, height: size.height + extra });
      }
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: resolve(SHOTS, `${view}-${size.width}-${colorScheme}.png`),
        animations: "disabled",
      });
    }
  }
}

/** An `/authorize` screen, which has no shell, at `AUTHORIZE_WIDTHS` in both schemes. */
function shootAuthorize(page: Page, view: string, settle: () => Promise<void>): Promise<void> {
  return shoot(page, view, settle, { widths: AUTHORIZE_WIDTHS, bare: true });
}

/**
 * Shoots an `/authorize` screen the flow is on as `authorize-<view>`, and
 * puts back the viewport and scheme it found. `ready` is on screen once the
 * screen is.
 */
export async function authorizeShots(
  flow: Flow,
  page: Page,
  view: string,
  ready: Locator,
): Promise<void> {
  await restoring(page, () =>
    flow.step(`surfaces: shoot /authorize's ${view}`, () =>
      shootAuthorize(page, `authorize-${view}`, () => expect(ready).toBeVisible()),
    ),
  );
}

/** Where Settings → Security's change of email is shot: the narrowest phone, and the width the layout's one breakpoint flips at. */
const CHANGE_EMAIL_WIDTHS = [
  { width: 320, height: 640 },
  { width: 768, height: 1024 },
] as const;

/**
 * Shoots a step of the change of email on Settings → Security as
 * `change-email-<view>`, at 320 and 768px in both schemes, with `ready` on
 * screen and `section` scrolled to the middle, and puts back the viewport and
 * scheme it found. At each width it checks that nothing runs past the screen
 * or the section, a long address included. `musubi-step-up-email` calls it
 * at each step.
 */
export async function changeEmailShots(
  flow: Flow,
  page: Page,
  view: string,
  ready: Locator,
  section: Locator,
): Promise<void> {
  const overflow: string[] = [];
  await restoring(page, () =>
    flow.step(`surfaces: shoot Settings' change of email, ${view}`, () =>
      shoot(
        page,
        `change-email-${view}`,
        async () => {
          await expect(ready).toBeVisible();
          // Centred, so a phone shows the step clear of its bottom bar and
          // a sheet over it shows what it was opened from.
          await section.evaluate((el) => el.scrollIntoView({ block: "center" }));
          const past = await section.evaluate((el) => ({
            width: window.innerWidth,
            page: document.documentElement.scrollWidth - window.innerWidth,
            section: el.scrollWidth - el.clientWidth,
          }));
          if (past.page > 0 || past.section > 0) {
            overflow.push(`${past.width}px: page +${past.page}, section +${past.section}`);
          }
        },
        { widths: CHANGE_EMAIL_WIDTHS },
      ),
    ),
  );
  flow.check(
    `change of email, ${view}: nothing runs past the screen or the section at 320 and 768px`,
    "",
    overflow.join(" | "),
  );
}

/** Rail, bottom bar, borders and focus, on the signed-in Connections page. */
async function shell(flow: Flow, page: Page): Promise<void> {
  const discover = rail(page).getByRole("link", { name: "Discover" });

  for (const colorScheme of SCHEMES) {
    await at(page, DESKTOP, colorScheme);
    const [div, field, ink] = await page.evaluate(() => {
      const box = document.createElement("div");
      box.className = "border";
      const input = document.createElement("input");
      input.className = "border";
      document.body.append(box, input);
      const read = [
        getComputedStyle(box).borderTopColor,
        getComputedStyle(input).borderTopColor,
        getComputedStyle(input).color,
      ];
      box.remove();
      input.remove();
      return read;
    });
    flow.check(
      `shell (${colorScheme}): a bare border draws the hairline`,
      await painted(discover, "var(--border)"),
      div ?? "",
    );
    flow.check(
      `shell (${colorScheme}): a bare-bordered field keeps its ink edge`,
      ink ?? "",
      field ?? "",
    );
  }

  await at(page, DESKTOP, "light");
  flow.check(
    "rail: a link fades its colours and never its outline",
    HOUSE_FADE,
    await computed(discover, "transition-property"),
  );
  const social = rail(page).getByText("Social", { exact: true });
  flow.check(
    "rail: the wordmark's tag rests in --subtle",
    await painted(social, "var(--subtle)"),
    await computed(social, "color"),
  );
  flow.check(
    "rail: --subtle is #8d8d8d in light",
    "rgb(141, 141, 141)",
    await computed(social, "color"),
  );

  await flow.step("surfaces: reach a rail link from the keyboard", () =>
    tabTo(page, rail(page).getByRole("link", { name: "Connections" }), discover),
  );
  flow.check(
    "rail: a focused link takes the house outline",
    "solid 2px 2px",
    await outline(discover),
  );
  flow.check(
    "rail: the outline is the focus colour",
    await painted(discover, "var(--ring)"),
    await computed(discover, "outline-color"),
  );

  const filters = page.getByRole("navigation", { name: "Connection filters" });
  const tabs = filters.getByRole("button");
  await flow.step("surfaces: reach a section tab from the keyboard", async () => {
    await expect(tabs.nth(1)).toBeVisible();
    await tabTo(page, tabs.first(), tabs.nth(1));
  });
  flow.check(
    "tabs: a focused tab draws its outline inside the scrolling row",
    "solid 2px -2px",
    await outline(tabs.nth(1)),
  );
  await flow.step("surfaces: shoot a focused section tab", () =>
    shoot(page, "connections-tab-focus", async () => {
      await tabTo(page, tabs.first(), tabs.nth(1));
    }),
  );

  await at(page, PHONE, "light");
  const bar = primaryBar(page);
  const tab = bar.getByRole("link", { name: "Discover" });
  const current = bar.getByRole("link", { name: "Connections" });
  await settled(tab);
  await settled(current);
  flow.check(
    "bottom bar: a resting tab's label is secondary ink",
    await painted(tab, "var(--muted-foreground)"),
    await computed(tab.getByText("Discover", { exact: true }), "color"),
  );
  flow.check(
    "bottom bar: a resting tab's icon is --subtle",
    await painted(tab, "var(--subtle)"),
    await computed(tab.locator("svg"), "color"),
  );
  flow.check(
    "bottom bar: the current tab draws a 2px bar on its top edge",
    "2px",
    await computed(current, "border-top-width"),
  );
  flow.check(
    "bottom bar: the current tab's bar is full ink",
    await painted(current, "var(--foreground)"),
    await computed(current, "border-top-color"),
  );
  flow.check(
    "bottom bar: a resting tab draws no bar",
    "rgba(0, 0, 0, 0)",
    await computed(tab, "border-top-color"),
  );
  await flow.step("surfaces: reach a bottom-bar tab from the keyboard", () =>
    tabTo(page, bar.getByRole("link", { name: "Search" }), tab),
  );
  flow.check(
    "bottom bar: a focused tab draws its outline inside the cell",
    "solid 2px -2px",
    await outline(tab),
  );
  await flow.step("surfaces: shoot a focused bottom-bar tab", () =>
    shoot(
      page,
      "bottom-bar-focus",
      async () => {
        await tabTo(page, bar.getByRole("link", { name: "Search" }), tab);
      },
      { widths: [PHONE] },
    ),
  );
}

/**
 * The rail's theme menu and account menu, then the phone's account menu: the
 * shared radio rows and their `aria-checked`, the house outline on two
 * controls drawn by hand, the account menu's separator as a hairline, and the
 * fade with no scale each menu opens and closes on. The account menu is also
 * the profile switcher; an account of one profile has nothing to switch to,
 * so it shows no profile rows (`musubi-passkey` switches between two once
 * Settings has added the second).
 */
async function menus(flow: Flow, page: Page): Promise<void> {
  await at(page, DESKTOP, "light");
  // Out of the way of every menu, so no row takes the pointer's highlight.
  await page.mouse.move(0, 0);
  const theme = rail(page).getByRole("button", { name: /^Theme:/ });
  const rows = page.getByRole("menuitemradio");
  // The rows again, by their `role` attribute, for reads that do not wait:
  // Kobalte can hide `<body>` from the accessibility tree for a frame or two
  // as a menu opens or unmounts, and the role engine then finds no row.
  const rowsNow = page.locator('[role="menu"] [role="menuitemradio"]');
  await flow.step("surfaces: open the theme menu from the keyboard", async () => {
    await theme.focus();
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
  });
  flow.check(
    "theme menu: the theme in force is the checked radio row",
    "System",
    (await page.getByRole("menuitemradio", { checked: true }).textContent()) ?? "",
  );
  flow.check(
    "theme menu: each row says whether it is checked",
    "true false false",
    (await rowsNow.evaluateAll((els) => els.map((el) => el.getAttribute("aria-checked")))).join(
      " ",
    ),
  );
  flow.check(
    "theme menu: a focused row takes the sunk fill",
    await painted(rows.nth(1), "var(--ui-surface-sunk)"),
    await computed(rows.nth(1), "background-color"),
  );
  // Musubi maps the contract's menu-row corner to its 8px `--radius-md`; its
  // small corner, 6px, is a checkbox's (`musubi-account-deletion`).
  flow.check(
    "theme menu: a row takes the 8px menu-row corner",
    "8px",
    await computed(rows.nth(1), "border-top-left-radius"),
  );
  await flow.step("surfaces: shoot the theme menu", async () => {
    await shoot(page, "theme-menu", () => expect(rows.nth(1)).toBeFocused(), {
      widths: [DESKTOP],
    });
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(0);
  });

  await at(page, DESKTOP, "light");
  const account = rail(page).getByRole("button", { name: /@/ });
  await flow.step("surfaces: reach the rail's account menu from the keyboard", () =>
    tabTo(page, rail(page).locator("nav a").last(), account),
  );
  flow.check(
    "rail: the account menu's trigger takes the house outline",
    "solid 2px 2px",
    await outline(account),
  );
  const menu = page.getByRole("menu");
  const rule = menu.getByRole("separator").first();
  const railOpened = await holdOverlay(page, '[role="menu"]', "ui-enter", 0);
  await flow.step("surfaces: open the rail's account menu", async () => {
    await page.keyboard.press("Enter");
    await expect(rule).toBeVisible();
  });
  fadesOnly(flow, "rail's account menu", "open", await railOpened());
  await menuSeparator(flow, "rail's account menu separator (light)", rule);
  await flow.step("surfaces: shoot the rail's account menu", () =>
    shoot(page, "account-menu", () => expect(rule).toBeVisible(), { widths: [DESKTOP] }),
  );
  await menuSeparator(flow, "rail's account menu separator (dark)", rule);
  const railClosed = await holdOverlay(page, '[role="menu"]', "ui-exit", 0.5);
  await flow.step("surfaces: close the rail's account menu", async () => {
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });
  fadesOnly(flow, "rail's account menu", "close", await railClosed());

  await at(page, PHONE, "light");
  const header = page.locator("header");
  // Found by its name: the avatar says nothing, so the trigger names itself.
  const avatar = header.getByRole("button", { name: /^Account menu, @/ });
  await flow.step("surfaces: reach the top bar's account menu from the keyboard", () =>
    tabTo(page, header.getByRole("button", { name: /^Theme:/ }), avatar),
  );
  flow.check(
    "top bar: the account menu's trigger takes the house outline",
    "solid 2px 2px",
    await outline(avatar),
  );
  // With one profile, the first row the keyboard reaches is the one to add another.
  const add = page.getByRole("menuitem", { name: "Add a profile" });
  const barOpened = await holdOverlay(page, '[role="menu"]', "ui-enter", 0);
  await flow.step("surfaces: open the top bar's account menu", async () => {
    await page.keyboard.press("Enter");
    await expect(add).toBeFocused();
  });
  flow.check(
    "account menu: one profile, so no profile rows to switch between",
    0,
    await rowsNow.count(),
  );
  fadesOnly(flow, "top bar's account menu", "open", await barOpened());
  await menuSeparator(flow, "top bar's account menu separator (light)", rule);
  await flow.step("surfaces: shoot the top bar's account menu", () =>
    shoot(page, "account-menu", () => expect(add).toBeFocused(), { widths: [PHONE] }),
  );
  await menuSeparator(flow, "top bar's account menu separator (dark)", rule);
  await at(page, PHONE, "light");
  await flow.step("surfaces: close the top bar's account menu", async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });
}

/**
 * A sheet: "Create a new profile", which Settings' add-a-profile card opens, at
 * the phone width. It slides up from its own height below the edge as it opens
 * and is part-way down half-way out, at full opacity and unscaled (DESIGN.md
 * §Motion); its title sits alone in the header, centred, at Musubi's title
 * step; its footer holds Cancel, then the commit. Then a finger drags it down
 * by its title row and lets go past a quarter of its height: it follows the
 * finger to the pixel, and closes. The finger goes through Chromium's own
 * input pipeline (CDP `Input.dispatchTouchEvent`), each event stamped with its
 * own time, so `touch-action` and the drag's speed are as on a phone. Shoots
 * the sheet at rest and half way down. Every check runs while the sheet is
 * idle: nothing is typed, so closing it changes nothing a later step reads.
 */
async function profileSheet(flow: Flow, page: Page): Promise<void> {
  await at(page, PHONE, "light");
  // The card's button, pressed only while the sheet is shut: the form's submit
  // inside the sheet has the same name.
  const open = page.getByRole("button", { name: "Create profile" });
  const dialog = page.getByRole("dialog", { name: "Create a new profile" });
  const title = dialog.getByRole("heading", { name: "Create a new profile" });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });

  const opened = await holdOverlay(page, '[role="dialog"]', "ui-sheet-enter", 0);
  await flow.step("surfaces: open the create-profile sheet", async () => {
    await open.click();
    await expect(title).toBeVisible();
  });
  slides(flow, "create-profile sheet", "open", await opened());
  await animationsSettled(page);
  flow.check(
    "create-profile sheet: the title is at title size and 500",
    await probedType(title, "text-title font-medium"),
    await type(title),
  );
  flow.check(
    "create-profile sheet: the title sits alone in the header, centred",
    true,
    await titleCentred(dialog, title),
  );
  flow.check(
    "create-profile sheet: the footer holds Cancel, then the commit",
    "Cancel | Create profile",
    await footerRow(cancel),
  );
  await flow.step("surfaces: shoot the create-profile sheet", () =>
    shoot(page, "profile-sheet", () => expect(title).toBeVisible(), { widths: [PHONE] }),
  );
  await at(page, PHONE, "light");
  const closed = await holdOverlay(page, '[role="dialog"]', "ui-sheet-exit", 0.5);
  await flow.step("surfaces: close the create-profile sheet", async () => {
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
  slides(flow, "create-profile sheet", "close", await closed());

  await flow.step("surfaces: reopen the create-profile sheet", async () => {
    await open.click();
    await expect(title).toBeVisible();
    await animationsSettled(page);
  });
  const box = (await title.boundingBox())!;
  const height = await dialog.evaluate((el) => (el as HTMLElement).offsetHeight);
  const offset = () =>
    dialog.evaluate((el) => {
      const t = getComputedStyle(el).transform;
      return t === "none" ? 0 : new DOMMatrixReadOnly(t).m42;
    });
  const session = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y0 = box.y + box.height / 2;
  // The scripted clock starts a second behind the page's and stays behind it,
  // so no event waits on its own time: the drag closes on distance, held
  // still before the lift, so only the order of the stamps matters.
  let t = Date.now() / 1000 - 1;
  const touch = async (kind: "touchStart" | "touchMove" | "touchEnd", y?: number) => {
    await session.send("Input.dispatchTouchEvent", {
      type: kind,
      timestamp: t,
      touchPoints: y === undefined ? [] : [{ x, y, id: 1 }],
    });
  };
  const travel = Math.round(height * 0.5);
  let worst = 0;
  await flow.step("surfaces: drag the create-profile sheet down by its title row", async () => {
    await touch("touchStart", y0);
    for (let i = 1; i <= 12; i++) {
      t += 0.016;
      const moved = (travel * i) / 12;
      await touch("touchMove", y0 + moved);
      worst = Math.max(worst, Math.abs((await offset()) - moved));
    }
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: resolve(SHOTS, "profile-sheet-drag-390-light.png") });
    t += 0.15;
    await touch("touchEnd");
    await expect(dialog).toHaveCount(0);
  });
  flow.check(
    "create-profile sheet: a drag down its title row follows the finger to the pixel",
    true,
    worst <= 1,
  );
  flow.check(
    "create-profile sheet: let go past a quarter of its height, it closes",
    0,
    await dialog.count(),
  );
  // The session stays attached until the page closes: detached here, it left
  // the passkey ceremonies later in `musubi-passkey` unanswered by the page's
  // virtual authenticator.
}

/**
 * Settings: the Profile section's name and the add-a-profile card's title at
 * title size, its hint in secondary ink and its field on the 8px corner, then
 * Security's rows and rules, drawn as hairlines.
 */
async function security(flow: Flow, page: Page, profileName: string): Promise<void> {
  // A passkey row: `Card radius="md" padding="sm"` inside its `li`, the nested row's 8px corner.
  const row = page
    .locator("li")
    .filter({ has: page.getByRole("button", { name: /^Rename / }) })
    .first()
    .locator(":scope > div");
  const hint = page.getByText("Handles cannot be changed.", { exact: true });
  await flow.step("surfaces: open Settings → Profile", async () => {
    await at(page, DESKTOP, "light");
    await rail(page).getByRole("link", { name: "Settings" }).click();
    await expect(hint).toBeVisible();
  });
  // The card's head, first in the page; Settings' profiles list names it again.
  const name = page.getByRole("main").getByText(profileName, { exact: true }).first();
  flow.check(
    "settings: the profile's name is at title size and 500",
    await probedType(name, "text-title font-medium"),
    await type(name),
  );
  // The person has one profile and a fresh browser, so the card that offers a
  // second one shows; its `CardTitle` is the one card title Musubi draws.
  const onboarding = page.getByRole("heading", { name: "Add another profile" });
  await expect(onboarding).toBeVisible();
  flow.check(
    "settings: the add-a-profile card's title is at title size and 500",
    await probedType(onboarding, "text-title font-medium"),
    await type(onboarding),
  );
  await flow.step("surfaces: shoot the add-a-profile card", () =>
    shoot(page, "profile-onboarding", () => expect(onboarding).toBeVisible()),
  );
  await profileSheet(flow, page);
  await at(page, DESKTOP, "light");
  flow.check(
    "settings: a field's hint is secondary ink",
    await painted(hint, "var(--muted-foreground)"),
    await computed(hint, "color"),
  );
  const handle = page.locator("input[disabled]").first();
  flow.check(
    "settings: a text field takes the 8px field corner",
    "8px",
    await computed(handle, "border-top-left-radius"),
  );
  await flow.step("surfaces: open Settings → Security", async () => {
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Security" })
      .click();
    await expect(page.getByRole("heading", { name: "Recovery codes" })).toBeVisible();
    await expect(row).toBeVisible();
  });
  flow.check(
    "security: a passkey row draws a 1px edge",
    "1px",
    await computed(row, "border-top-width"),
  );
  flow.check(
    "security: a passkey row's edge is the hairline",
    await painted(row, "var(--border)"),
    await computed(row, "border-top-color"),
  );
  await securityPanelSurfaces(flow, page, row);
  const rule = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Recovery codes" }) });
  flow.check(
    "security: the rule between sections is 1px",
    "1px",
    await computed(rule, "border-top-width"),
  );
  flow.check(
    "security: the rule between sections is the hairline",
    await painted(rule, "var(--border)"),
    await computed(rule, "border-top-color"),
  );
  await flow.step("surfaces: shoot Settings → Security", () =>
    shoot(page, "security", async () => {
      await expect(row).toBeVisible();
      await settled(row);
    }),
  );
}

/**
 * Settings → Security's own parts, each read against a probe wearing the
 * classes the contract gives it: the panel headings at `DialogTitle`'s type,
 * a passkey row as a nested `Card` (8px corner, 16px inside, the card's
 * fill), its meta line and its actions 40px tall on a phone, the only
 * passkey's Remove disabled and described by the line that says why, and the
 * "Signing in somewhere new?" summary taking Button's ring from the keyboard.
 */
async function securityPanelSurfaces(flow: Flow, page: Page, row: Locator): Promise<void> {
  for (const name of ["Passkeys", "Authenticator app", "Recovery codes"]) {
    const heading = page.getByRole("heading", { name, exact: true });
    flow.check(
      `security: the "${name}" heading is at the title step and weight`,
      await probedType(heading, "text-ui-md font-ui-title"),
      await type(heading),
    );
  }
  flow.check(
    "security: a passkey row takes the nested card's 8px corner",
    await probed(row, "rounded-ui-md", "border-top-left-radius"),
    await computed(row, "border-top-left-radius"),
  );
  flow.check("security: a passkey row is 16px inside", "16px 16px 16px 16px", await padding(row));
  flow.check(
    "security: a passkey row takes the card's fill",
    await painted(row, "var(--ui-surface)"),
    await computed(row, "background-color"),
  );
  const meta = row.getByText(/^Added /);
  flow.check(
    "security: a passkey row's meta line is the meta step in the secondary ink",
    `${await probedType(meta, "text-ui-xs font-normal")} ${await probed(meta, "text-ui-ink-secondary", "color")}`,
    `${await type(meta)} ${await computed(meta, "color")}`,
  );
  await onPhone(page, async () => {
    await phoneTall(flow, row.getByRole("button", { name: /^Rename / }), "security: Rename");
    await phoneTall(flow, row.getByRole("button", { name: /^Remove / }), "security: Remove");
  });
  // `onPhone` hands the scheme back to the system, which the app follows
  // live: pin light again and wait for `.dark` to follow, or the probe and
  // the summary below can be read either side of the switch.
  await at(page, DESKTOP, "light");
  // The account's one passkey: its Remove is disabled, and the line under the
  // list says why. Disabled, it takes no focus, so the keyboard reaches the
  // summary from Rename.
  const remove = row.getByRole("button", { name: /^Remove / });
  flow.check("security: the only passkey's Remove is disabled", true, await remove.isDisabled());
  flow.check(
    "security: the only passkey's Remove is described by the line that says why",
    "You can't remove your last passkey.",
    await remove.evaluate((el) =>
      (el.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .trim(),
    ),
  );
  const summary = page.getByText("Signing in somewhere new?", { exact: true });
  await tabTo(page, row.getByRole("button", { name: /^Rename / }), summary);
  flow.check(
    "security: the summary takes Button's 2px focus ring, no outline",
    `none ${await probed(summary, "ring-2 ring-ui-focus", "box-shadow")}`,
    `${await computed(summary, "outline-style")} ${await computed(summary, "box-shadow")}`,
  );
  // Focus leaves the page's controls, so the shots after this show no ring.
  await summary.evaluate((el) => (el as HTMLElement).blur());
}

/**
 * A removal's step-up sheet on a phone: a bottom sheet as wide as the screen,
 * shot in both schemes.
 */
export async function removalSheetSurfaces(flow: Flow, page: Page, sheet: Locator): Promise<void> {
  flow.check(
    "removal sheet: the title sits alone in the header, centred",
    true,
    await titleCentred(sheet, sheet.getByRole("heading", { level: 2 })),
  );
  flow.check(
    "removal sheet: the title row sticks, with no line and no fade under it at rest",
    "sticky rgba(0, 0, 0, 0) 0",
    await titleRowAtRest(sheet.getByRole("heading", { level: 2 })),
  );
  flow.check(
    "removal sheet: one line under the title, and none of the old ones",
    true,
    await sheet.evaluate(
      (el) =>
        el.querySelectorAll("p").length === 1 &&
        !/Re-authenticate|fresh authentication|Choose a method/.test(el.textContent ?? ""),
    ),
  );
  flow.check(
    "removal sheet: the footer reads Cancel, then Use passkey",
    "Cancel | Use passkey",
    await footerRow(sheet.getByRole("button", { name: "Cancel", exact: true })),
  );
  await restoring(page, async () => {
    await at(page, PHONE, "light");
    const box = await sheet.boundingBox();
    flow.check(
      "removal sheet: as wide as a 390px screen",
      PHONE.width,
      Math.round(box?.width ?? 0),
    );
    flow.check(
      "removal sheet: pinned to the bottom edge",
      PHONE.height,
      Math.round((box?.y ?? 0) + (box?.height ?? 0)),
    );
    // On a phone short enough that the sheet passes its 85% cap, the built
    // stylesheet's scroll timeline holds: scrolled to the end, the title row
    // is still stuck and the fade under it is whole. Read before the shot,
    // which cancels a scroll-driven run for its frame.
    await page.setViewportSize({
      width: PHONE.width,
      height: Math.floor(((box?.height ?? 0) - 48) / 0.85),
    });
    flow.check(
      "removal sheet: on a short phone, scrolled to the end, the title row stays with the fade whole under it",
      "true sticky 1",
      await sheet.getByRole("heading", { level: 2 }).evaluate(async (title) => {
        const panel = title.closest<HTMLElement>('[role="dialog"]')!;
        const header = title.parentElement!;
        panel.scrollTop = panel.scrollHeight;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const fade = getComputedStyle(header, "::after").opacity;
        const read = `${panel.scrollHeight > panel.clientHeight} ${getComputedStyle(header).position} ${fade}`;
        panel.scrollTop = 0;
        return read;
      }),
    );
    await flow.step("surfaces: shoot the removal sheet", () =>
      shoot(page, "totp-remove-sheet", () => expect(sheet).toBeVisible(), { widths: [PHONE] }),
    );
  });
}

/**
 * `/privacy` and `/terms`: the page head and the body, on Musubi's scale.
 * `/privacy` is a page load; `/terms` is reached inside the app, as the
 * router's own move to a new address, so the pair lists the profiles once.
 * Each signed-in page load lists them, and `musubi-passkey` keeps its lists
 * to eight of the run's ten a minute.
 */
async function legal(flow: Flow, page: Page): Promise<void> {
  for (const [view, title] of [
    ["privacy", "Privacy Notice"],
    ["terms", "Terms of Service"],
  ] as const) {
    const heading = page.getByRole("heading", { level: 1, name: title });
    await flow.step(`surfaces: open /${view}`, async () => {
      if (view === "privacy") {
        await page.goto(`${ORIGINS.musubi}/${view}`);
      } else {
        await page.evaluate((path) => {
          history.pushState(null, "", path);
          dispatchEvent(new PopStateEvent("popstate"));
        }, `/${view}`);
      }
      await at(page, DESKTOP, "light");
      await expect(heading).toBeVisible();
    });
    const prose = page.locator(".prose-legal");
    const h2 = prose.locator("h2").first();
    const p = prose.locator("h2 ~ p").first();
    flow.check(`${view}: a section heading is 14px at 500`, "14px 500", await type(h2));
    flow.check(`${view}: a paragraph is 13px`, "13px", await computed(p, "font-size"));
    flow.check(`${view}: a paragraph's line is 1.65`, "21.45px", await computed(p, "line-height"));
    flow.check(`${view}: the title is 24px at 500`, "24px 500", await type(heading));
    const updated = page.getByText(/^Last updated:/);
    flow.check(
      `${view}: the "Last updated" line is a 13px subtitle on an 18px line`,
      "13px 18px",
      `${await computed(updated, "font-size")} ${await computed(updated, "line-height")}`,
    );
    if (view === "privacy") {
      flow.check(
        "privacy: a subsection heading is 13px at 500",
        "13px 500",
        await type(prose.locator("h3").first()),
      );
    } else {
      const list = prose.locator("ul").first();
      flow.check("terms: a list takes discs", "disc", await computed(list, "list-style-type"));
      flow.check(
        "terms: a list item is 13px on a 1.65 line",
        "13px 21.45px",
        `${await computed(list.locator("li").first(), "font-size")} ${await computed(list.locator("li").first(), "line-height")}`,
      );
      flow.check(
        "terms: bold in the body is 500",
        "500",
        await computed(prose.locator("strong").first(), "font-weight"),
      );
    }
    // The contact address: a link inside a sentence on /privacy, and the
    // whole paragraph under "Contact" on /terms. `.prose-legal` sets no rule
    // on `a`, so the link classes alone decide it.
    const address = prose.locator('a[href^="mailto:"]').first();
    await settled(address);
    flow.check(
      `${view}: the contact address flows in its line`,
      "inline",
      await computed(address, "display"),
    );
    await inlineLink(flow, `${view}: the contact address`, address);
    await flow.step(`surfaces: shoot /${view}`, () =>
      shoot(page, view, () => expect(heading).toBeVisible(), { whole: true }),
    );
  }
}

/**
 * One notice the shell draws — the signed-out note, a failed list, a page that
 * did not load — measured and pictured at both widths in both schemes: its
 * ink against a probe painted with `token`, the contract colour its tone
 * names, so a tone that resolves elsewhere fails here. Shot into
 * `screenshots/musubi-surfaces/<view>-<width>-<scheme>.png`. Leaves the
 * viewport and scheme as it found them.
 */
export async function musubiNotice(
  flow: Flow,
  page: Page,
  view: string,
  notice: Locator,
  token: string,
): Promise<void> {
  const viewport = page.viewportSize();
  for (const size of WIDTHS) {
    for (const colorScheme of SCHEMES) {
      await at(page, size, colorScheme);
      await expect(notice).toBeVisible();
      await settled(notice);
      flow.check(
        `${view} (${size.width}px, ${colorScheme}): the notice's ink is ${token}`,
        await painted(notice, `var(${token})`),
        await computed(notice, "color"),
      );
    }
  }
  await flow.step(`surfaces: shoot ${view}`, () =>
    shoot(page, view, () => expect(notice).toBeVisible()),
  );
  if (viewport) await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: null });
}

/**
 * Every surface above, then the viewport and scheme the flow had, so its next
 * step finds the page as it left it.
 */
export async function musubiSurfaces(flow: Flow, page: Page, profileName: string): Promise<void> {
  const viewport = page.viewportSize();
  await shell(flow, page);
  await menus(flow, page);
  await security(flow, page, profileName);
  await phoneTargets(flow, page);
  await legal(flow, page);
  if (viewport) await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: null });
}

/**
 * Every button and link in the shell and each Settings tab at 390px, read
 * where `security` leaves the page: the top bar, the bottom bar, the banners
 * and notices, and the page. A link inside a sentence is left out, as WCAG
 * 2.5.8 leaves it: it is set in the sentence's own line. Moves between tabs
 * inside the page, so no page load lists the profiles again.
 */
async function phoneTargets(flow: Flow, page: Page): Promise<void> {
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  // By name and height, once each: the shell's controls are on every tab.
  const short = new Set<string>();
  await at(page, PHONE, "light");
  for (const tab of ["Profile", "Account", "Security", "Connected apps"]) {
    await flow.step(`surfaces: Settings → ${tab} at 390px`, async () => {
      await sections.getByRole("button", { name: tab, exact: true }).click();
      await expect(sections.getByRole("button", { name: tab, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await animationsSettled(page);
    });
    const found = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("a[href], button, summary")]
        .filter((el) => el.checkVisibility() && getComputedStyle(el).display !== "inline")
        .map((el) => ({
          name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim(),
          height: Math.round(el.getBoundingClientRect().height),
        }))
        .filter((el) => el.height < 40)
        .map((el) => `${el.name} ${el.height}`),
    );
    for (const entry of found) short.add(entry);
  }
  flow.check(
    "phone: every button and link in the shell and Settings is at least 40px tall",
    "",
    [...short].toSorted().join(" | "),
  );
}

/**
 * Runs `body`, then puts back the viewport the flow had, the system scheme and
 * the system's motion preference.
 */
async function restoring(page: Page, body: () => Promise<void>): Promise<void> {
  const viewport = page.viewportSize();
  try {
    await body();
  } finally {
    if (viewport) await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: null, reducedMotion: null });
  }
}

/** Runs `body` at the phone width, then puts back what `restoring` does. */
export async function onPhone(page: Page, body: () => Promise<void>): Promise<void> {
  await restoring(page, async () => {
    await page.setViewportSize(PHONE);
    await body();
  });
}

/**
 * A row's action on a phone: 40px tall, as every row action is below `md`
 * (`max-md:h-10`). Read at the width the page is at; `onPhone` sets it.
 */
export async function phoneTall(flow: Flow, button: Locator, what: string): Promise<void> {
  await expect(button).toBeVisible();
  flow.check(`${what}: 40px tall on a phone`, "40px", await computed(button, "height"));
}

/**
 * The code boxes' digits (`OtpInput`, through `--ui-text-md`): on Musubi's
 * title step from 768px, as a text field is, and 16px below it, where the
 * mobile input rule keeps a focused field from zooming the page (DESIGN.md
 * §Typography). `box` is one shown box; the flow passes the authenticator
 * setup's first. Read at the flow's own width, at 768px and on a phone; puts
 * back the viewport.
 */
export async function otpDigitSurfaces(flow: Flow, page: Page, box: Locator): Promise<void> {
  await expect(box).toBeVisible();
  const titleSize = await probed(box, "text-title", "font-size");
  flow.check("code boxes: a digit is at title size", titleSize, await computed(box, "font-size"));
  await restoring(page, async () => {
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(box).toBeVisible();
    flow.check(
      "code boxes at 768px: a digit is at title size",
      titleSize,
      await computed(box, "font-size"),
    );
    await page.setViewportSize(PHONE);
    await expect(box).toBeVisible();
    flow.check("code boxes on a phone: a digit is 16px", "16px", await computed(box, "font-size"));
  });
}

/** The vertical space between the bottom of `above` and the top of `below`, in whole px. */
async function gapBetween(above: Locator, below: Locator): Promise<string> {
  // The two boxes are read one after the other, so every animation that ends
  // is waited out first and nothing on the page moves between the reads, but
  // a loading pulse and the Resend wait's fill, which `animationsSettled`
  // leaves running.
  await animationsSettled(above.page());
  const [a, b] = await Promise.all([above.boundingBox(), below.boundingBox()]);
  if (!a || !b) return "no box";
  return `${Math.round(b.y - (a.y + a.height))}px`;
}

/** The text of every element `target`'s `aria-describedby` names, in order. */
function description(target: Locator): Promise<string> {
  return target.evaluate((el) =>
    (el.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter((id) => id !== "")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" "),
  );
}

/**
 * A plain `Field` label (`@shared/ui`'s `Field`, `labelTreatment="plain"`):
 * `Label`'s default look — the control type step at 500, the full ink, the
 * words as written — 6px above its control.
 */
async function plainLabel(
  flow: Flow,
  name: string,
  label: Locator,
  control: Locator,
): Promise<void> {
  flow.check(
    `${name}: the label takes the control step at 500`,
    await probedType(label, "text-ui-base font-medium"),
    await type(label),
  );
  flow.check(
    `${name}: the label is full ink`,
    await painted(label, "var(--ui-ink)"),
    await computed(label, "color"),
  );
  flow.check(
    `${name}: the label is set as written`,
    "none",
    await computed(label, "text-transform"),
  );
  flow.check(
    `${name}: the label sits 6px above its control`,
    "6px",
    await gapBetween(label, control),
  );
}

/**
 * A form dialog's body and footer: the fields padded 16px from the dialog's
 * edge, the actions in `DialogFooter` under a hairline. `field` is one of the
 * body's fields, `action` the footer's commit button.
 */
async function formDialog(flow: Flow, label: string, field: Locator, action: Locator) {
  // The field sits in its label's column; the column sits in the body.
  const body = field.locator("xpath=../..");
  const footer = action.locator("xpath=..");
  flow.check(
    `${label}: the footer reads Cancel, then the commit`,
    `Cancel | ${((await action.textContent()) ?? "").trim()}`,
    await footerRow(footer.getByRole("button", { name: "Cancel", exact: true })),
  );
  flow.check(`${label}: the body is padded 16px`, "16px 16px 16px 16px", await padding(body));
  flow.check(`${label}: the footer is padded 16px`, "16px 16px 16px 16px", await padding(footer));
  flow.check(
    `${label}: the footer draws a 1px rule`,
    "1px",
    await computed(footer, "border-top-width"),
  );
  flow.check(
    `${label}: the footer's rule is the hairline`,
    await painted(footer, "var(--border)"),
    await computed(footer, "border-top-color"),
  );
}

/**
 * A dialog's `DialogTitle`, on Musubi's title step at 500 (DESIGN.md
 * §Typography), alone in its header and centred (§Responsive layout, Dialogs).
 */
async function dialogTitle(flow: Flow, label: string, dialog: Locator, name: string) {
  const title = dialog.getByRole("heading", { name });
  flow.check(
    `${label}: the title is at title size and 500`,
    await probedType(title, "text-title font-medium"),
    await type(title),
  );
  flow.check(
    `${label}: the title sits alone in the header, centred`,
    true,
    await titleCentred(dialog, title),
  );
}

/**
 * The organisation create dialog, filled and not yet sent: the fade it opened
 * on (`opened`, held from before the click), its title, its padded body and
 * its footer, measured and shot as card and as sheet.
 */
export async function orgCreateDialogSurfaces(
  flow: Flow,
  page: Page,
  opened: () => Promise<HeldFrame>,
): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Create organisation" });
  const field = dialog.getByLabel("Handle", { exact: true });
  const create = dialog.getByRole("button", { name: "Create", exact: true });
  fadesOnly(flow, "create dialog (card)", "open", await opened());
  await dialogTitle(flow, "create dialog", dialog, "Create organisation");
  await formDialog(flow, "create dialog", field, create);
  await plainLabel(
    flow,
    "create dialog: Handle",
    dialog.getByText("Handle", { exact: true }),
    field,
  );
  flow.check(
    "create dialog: the handle is described by its hint",
    "Lowercase letters, numbers, and underscores only.",
    await description(field),
  );
  await restoring(page, () =>
    flow.step("surfaces: shoot the create dialog", () =>
      shoot(page, "org-create-dialog", () => expect(dialog).toBeVisible()),
    ),
  );
}

/** The organisation edit dialog, filled and not yet saved. */
export async function orgEditDialogSurfaces(flow: Flow, page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Edit organisation" });
  await dialogTitle(flow, "edit dialog", dialog, "Edit organisation");
  await formDialog(
    flow,
    "edit dialog",
    dialog.getByLabel("Name", { exact: true }),
    dialog.getByRole("button", { name: "Save", exact: true }),
  );
}

/**
 * The organisations list: a row is a `Card` inside its link, on the card's
 * fill in both themes and the 16px corner, which keeps its fill under the
 * pointer while its chevron turns to full ink.
 */
export async function orgListSurfaces(flow: Flow, page: Page, link: Locator): Promise<void> {
  const card = link.locator(":scope > div");
  await restoring(page, async () => {
    for (const colorScheme of SCHEMES) {
      await at(page, DESKTOP, colorScheme);
      // Off the row: a read under the pointer would see the hover fill.
      await page.mouse.move(0, 0);
      await settled(card);
      flow.check(
        `organisations (${colorScheme}): a row takes the card's fill`,
        await painted(card, "var(--card)"),
        await computed(card, "background-color"),
      );
    }
    flow.check(
      "organisations: a row takes the 16px card corner",
      "16px",
      await computed(card, "border-top-left-radius"),
    );
    // An organisation's avatar is a square with 8px corners (the owner's D5).
    flow.check(
      "organisations: an organisation's avatar has 8px corners",
      "8px",
      await computed(card.locator("[data-org-avatar]"), "border-top-left-radius"),
    );
    // The card keeps its fill under the pointer; the chevron marks the hover.
    const chevron = card.locator("svg");
    await link.hover();
    await settled(chevron);
    await settled(card);
    flow.check(
      "organisations: a hovered row keeps the card's fill",
      await painted(card, "var(--card)"),
      await computed(card, "background-color"),
    );
    flow.check(
      "organisations: a hovered row's chevron is full ink",
      await painted(chevron, "var(--foreground)"),
      await computed(chevron, "color"),
    );
    await page.mouse.move(0, 0);
    await flow.step("surfaces: shoot the organisations list", () =>
      shoot(page, "organisations", () => expect(card).toBeVisible()),
    );
  });
}

/**
 * An organisation's page: its avatar a square with 8px corners and a member's
 * a circle; a member's name at title size and 500, and the role as an
 * outlined `Chip` tag — pill corner, hairline edge, secondary ink, 12px, set
 * as written — reading "Admin" for the owner and "Member" for the member,
 * never the API's raw value. Shot at 390 and 1440px in both schemes.
 */
export async function orgRosterSurfaces(flow: Flow, page: Page, memberName: string): Promise<void> {
  const main = page.getByRole("main");
  // The organisation's avatar is a square with 8px corners; a person's stays
  // a circle (the owner's D5).
  flow.check(
    "organisation: its avatar has 8px corners",
    "8px",
    await computed(main.locator("[data-org-avatar]"), "border-top-left-radius"),
  );
  const personAvatar = main
    .getByText(memberName, { exact: true })
    .locator("xpath=ancestor::div[1]/preceding-sibling::span[1]");
  flow.check(
    "roster: a person's avatar stays a circle",
    await probed(personAvatar, "rounded-pill", "border-top-left-radius"),
    await computed(personAvatar, "border-top-left-radius"),
  );
  const name = main.getByText(memberName, { exact: true });
  flow.check(
    "roster: a member's name is at title size and 500",
    await probedType(name, "text-title font-medium"),
    await type(name),
  );
  const chip = main.getByText("Member", { exact: true });
  flow.check(
    "roster: the role chip takes the pill corner",
    await probed(chip, "rounded-pill", "border-top-left-radius"),
    await computed(chip, "border-top-left-radius"),
  );
  flow.check(
    "roster: the role chip draws a 1px edge",
    "1px",
    await computed(chip, "border-top-width"),
  );
  flow.check(
    "roster: the role chip's edge is the hairline",
    await painted(chip, "var(--border)"),
    await computed(chip, "border-top-color"),
  );
  flow.check(
    "roster: the role chip's word is secondary ink",
    await painted(chip, "var(--muted-foreground)"),
    await computed(chip, "color"),
  );
  flow.check("roster: the role chip's word is 12px", "12px", await computed(chip, "font-size"));
  flow.check(
    "roster: the role chip is set as written",
    "none",
    await computed(chip, "text-transform"),
  );
  flow.check(
    "roster: the role chip reads in sentence case",
    "Member",
    (await chip.textContent()) ?? "",
  );
  flow.check(
    "roster: the owner's role reads Admin",
    1,
    await main.getByText("Admin", { exact: true }).count(),
  );
  await restoring(page, () =>
    flow.step("surfaces: shoot the organisation's roster", () =>
      shoot(page, "organisation", async () => {
        await expect(chip).toBeVisible();
        await settled(chip);
      }),
    ),
  );
}

/** A search result's name at title size and 500, and the rail's field at `Input`'s own 36px. */
export async function searchSurfaces(
  flow: Flow,
  page: Page,
  option: Locator,
  resultName: string,
): Promise<void> {
  const name = option.getByText(resultName, { exact: true });
  flow.check(
    "search: an organisation's avatar has 8px corners",
    "8px",
    await computed(option.locator("[data-org-avatar]"), "border-top-left-radius"),
  );
  flow.check(
    "search: a result's name is at title size and 500",
    await probedType(name, "text-title font-medium"),
    await type(name),
  );
  flow.check(
    "search: the rail's field is Input's 36px",
    "36px",
    await computed(
      page.getByRole("combobox", { name: "Search people and organisations" }),
      "height",
    ),
  );
}

/**
 * `/authorize` with no request id: the dead-end box, a `Card` on the card's
 * fill in both themes. Opened with a page load; the route runs outside the
 * session provider, so it trades no cookie for a token and lists no profiles.
 */
export async function authorizeDeadSurfaces(flow: Flow, page: Page): Promise<void> {
  const heading = page.getByRole("heading", { level: 1, name: "This sign-in link is not valid." });
  await flow.step("surfaces: open /authorize with no request", async () => {
    await page.goto(`${ORIGINS.musubi}/authorize`);
    await expect(heading).toBeVisible();
  });
  // The heading and its line share a block inside the card.
  const box = heading.locator("xpath=../..");
  await restoring(page, async () => {
    for (const colorScheme of SCHEMES) {
      await at(page, DESKTOP, colorScheme, true);
      await settled(box);
      flow.check(
        `authorize (${colorScheme}): the dead-end box takes the card's fill`,
        await painted(box, "var(--card)"),
        await computed(box, "background-color"),
      );
    }
    flow.check(
      "authorize: the dead-end box takes the 16px card corner",
      "16px",
      await computed(box, "border-top-left-radius"),
    );
    await flow.step("surfaces: shoot /authorize's dead end", () =>
      shootAuthorize(page, "authorize-dead", () => expect(heading).toBeVisible()),
    );
  });
}

/** The colours a CSS block names: `--name` to its value, as written. */
function customProperties(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*([^;}]+)/g)].map(([, name, value]) => [
      name!,
      value!.trim().toLowerCase(),
    ]),
  );
}

/** The first `selector { … }` block at the top level of Musubi's `App.css`. */
function appCssBlock(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {\n`);
  return customProperties(css.slice(start, css.indexOf("\n}", start + 1)));
}

/** osn-api's policy for its own error page: its inline style, and nothing else. */
const ERROR_PAGE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

/**
 * osn-api's page for an `/authorize` it cannot hand to Musubi, which the flow
 * has just opened (`response`): no wire code anywhere in it, no `<code>`, a
 * title of its own, a policy that allows its inline style alone, and
 * Musubi's colours — the values in its inline CSS equal to `App.css`'s
 * (`:root` for light, `.dark` for dark), and what the page paints equal to
 * them in each scheme. It cannot read Musubi's stylesheet, so a change to
 * either side fails here. Shot at `AUTHORIZE_WIDTHS` in both schemes, without
 * `at()`, which waits for Musubi's `.dark` class.
 */
export async function authorizeErrorPageSurfaces(
  flow: Flow,
  page: Page,
  response: Response,
  code: string,
): Promise<void> {
  const html = await response.text();
  flow.check("error page: no <code> element", false, html.includes("<code"));
  flow.check(`error page: the wire code ${code} appears nowhere`, false, html.includes(code));
  flow.check(
    "error page: the code's sentence",
    true,
    html.includes("We don't recognise the app that sent you here"),
  );
  flow.check("error page: its own title", AUTHORIZE_TITLES.errorPage, await page.title());
  const headers = response.headers();
  flow.check(
    "error page: a policy that allows its inline style alone",
    ERROR_PAGE_POLICY,
    headers["content-security-policy"] ?? "",
  );
  flow.check("error page: nosniff", "nosniff", headers["x-content-type-options"] ?? "");

  const appCss = readFileSync(resolve(REPO_ROOT, "musubi/social/src/App.css"), "utf8");
  const style = (await page.locator("style").textContent()) ?? "";
  const pageDark = customProperties(style.slice(0, style.indexOf("}")));
  const lightAt = style.indexOf("prefers-color-scheme:light");
  const pageLight = customProperties(style.slice(lightAt, style.indexOf("}", lightAt)));
  const ink = {
    light: [appCssBlock(appCss, ":root"), pageLight],
    dark: [appCssBlock(appCss, ".dark"), pageDark],
  } as const;
  for (const colorScheme of SCHEMES) {
    const [app, own] = ink[colorScheme];
    flow.check(
      `error page (${colorScheme}): five colours in its inline CSS`,
      "background border card foreground muted-foreground",
      Object.keys(own).toSorted().join(" "),
    );
    for (const [name, value] of Object.entries(own)) {
      flow.check(`error page (${colorScheme}): --${name} is App.css's`, app[name] ?? "", value);
    }
  }

  const card = page.locator(".card");
  const line = card.locator("p");
  await restoring(page, async () => {
    for (const colorScheme of SCHEMES) {
      await page.emulateMedia({ colorScheme });
      const app = ink[colorScheme][0];
      const reads = [
        ["the page's ground", page.locator("body"), "background-color", "background"],
        ["the heading's ink", page.locator("h1"), "color", "foreground"],
        ["the card's fill", card, "background-color", "card"],
        ["the card's edge", card, "border-top-color", "border"],
        ["the line's ink", line, "color", "muted-foreground"],
      ] as const;
      for (const [what, target, property, name] of reads) {
        flow.check(
          `error page (${colorScheme}): ${what} paints App.css's --${name}`,
          await painted(card, app[name] ?? ""),
          await computed(target, property),
        );
      }
    }
    await flow.step("surfaces: shoot osn-api's /authorize error page", async () => {
      mkdirSync(SHOTS, { recursive: true });
      for (const size of AUTHORIZE_WIDTHS) {
        for (const colorScheme of SCHEMES) {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme });
          await page.screenshot({
            path: resolve(SHOTS, `authorize-error-page-${size.width}-${colorScheme}.png`),
            animations: "disabled",
          });
        }
      }
    });
  });
}

/**
 * `/authorize`'s consent screen for a first-party client: "Verified by Musubi"
 * a `text-meta` line at 500, and the chosen profile's name at title size and
 * 500.
 */
export async function authorizeVerifiedSurfaces(
  flow: Flow,
  page: Page,
  profileName: string,
): Promise<void> {
  const verified = page.getByText("Verified by Musubi", { exact: true });
  flow.check(
    "authorize: the first-party mark takes text-meta at 500",
    await probedType(verified, "text-meta font-medium"),
    await type(verified),
  );
  flow.check(
    "authorize: the first-party mark is 12px",
    "12px",
    await computed(verified, "font-size"),
  );
  const name = page.getByText(profileName, { exact: true });
  flow.check(
    "authorize: the chosen profile's name is at title size and 500",
    await probedType(name, "text-title font-medium"),
    await type(name),
  );
}

/**
 * `/authorize`'s consent screen for a third-party client: "Third-party app" an
 * outlined `Chip` tag — pill corner, hairline edge — whose word keeps 500 at
 * 12px, and each scope row a `Card` on the card's fill in both themes.
 */
export async function authorizeThirdPartySurfaces(flow: Flow, page: Page): Promise<void> {
  const word = page.getByText("Third-party app", { exact: true });
  const chip = word.locator("xpath=..");
  flow.check("authorize: the third-party mark is 12px at 500", "12px 500", await type(word));
  flow.check(
    "authorize: the third-party chip takes the pill corner",
    await probed(chip, "rounded-pill", "border-top-left-radius"),
    await computed(chip, "border-top-left-radius"),
  );
  flow.check(
    "authorize: the third-party chip draws a 1px edge",
    "1px",
    await computed(chip, "border-top-width"),
  );
  flow.check(
    "authorize: the third-party chip's edge is the hairline",
    await painted(chip, "var(--border)"),
    await computed(chip, "border-top-color"),
  );
  // The app's name is its own words: it breaks anywhere, and at 320px the
  // checks under it stay on screen beside it.
  const name = page.getByRole("heading", { level: 1 });
  flow.check(
    "authorize: the app's name breaks anywhere",
    "anywhere",
    await computed(name, "overflow-wrap"),
  );
  const checks = chip.locator("xpath=..");
  await restoring(page, async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    const box = await checks.boundingBox();
    flow.check(
      "authorize at 320px: the third-party chip and the domain stay inside the screen",
      true,
      box !== null && box.x >= 0 && box.x + box.width <= 320,
    );
    await expect(word).toBeInViewport();
  });
  const scopeRow = page.getByRole("listitem").first().locator(":scope > div");
  await restoring(page, async () => {
    for (const colorScheme of SCHEMES) {
      await at(page, DESKTOP, colorScheme, true);
      await settled(scopeRow);
      flow.check(
        `authorize (${colorScheme}): a scope row takes the card's fill`,
        await painted(scopeRow, "var(--card)"),
        await computed(scopeRow, "background-color"),
      );
    }
    flow.check(
      "authorize: a scope row takes the 16px card corner",
      "16px",
      await computed(scopeRow, "border-top-left-radius"),
    );
    await flow.step("surfaces: shoot /authorize's third-party consent", () =>
      shootAuthorize(page, "authorize-third-party", () => expect(word).toBeVisible()),
    );
  });
}

/**
 * A signed-out page's note: the message alone in the `<output>`, one Sign in
 * under it outside the live region, which opens the shell's sign-in dialog
 * and takes focus back when it closes.
 */
export async function signedOutSurfaces(flow: Flow, page: Page, message: string): Promise<void> {
  const main = page.getByRole("main");
  // No `.first()`: strict mode fails if the note draws its button twice.
  const signIn = main.getByRole("button", { name: "Sign in" });
  const note = main.getByRole("status").filter({ hasText: message });
  await expect(signIn).toBeVisible();
  flow.check(
    "signed out: the note's live region holds the message alone",
    message,
    (await note.textContent()) ?? "",
  );
  flow.check(
    "signed out: the note's Sign in sits outside its live region",
    true,
    await signIn.evaluate((el) => el.closest("output") === null),
  );
  const dialog = page.getByRole("dialog", { name: "Sign in to Musubi", exact: true });
  await flow.step("surfaces: open sign-in from the signed-out note", async () => {
    await signIn.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(signIn).toBeFocused();
  });
  flow.check(
    "signed out: closing the dialog gives focus back to the note's Sign in",
    true,
    await signIn.evaluate((el) => el === document.activeElement),
  );
  await restoring(page, () =>
    flow.step("surfaces: shoot the signed-out note", () =>
      shoot(page, "signed-out", () => expect(signIn).toBeVisible()),
    ),
  );
}

/**
 * The create-account dialog's details step, before anything is typed: every
 * field's label a plain `Field` label 6px above its control — Email's too,
 * though it is a bare `Label` beside its "i" — and the date of birth read with
 * its hint as its description. Then the "i" opens its popover, the one
 * Popover Musubi draws, held at its first frame opening and half-way closing
 * and found to fade with no scale, as the menus and card dialogs do (DESIGN.md
 * §Motion); the dialog stays open behind it.
 */
export async function registerFieldSurfaces(flow: Flow, page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Create your Musubi account", exact: true });
  const dob = dialog.getByLabel("Date of birth");
  await expect(dob).toBeVisible();
  await plainLabel(
    flow,
    "register: Date of birth",
    dialog.getByText("Date of birth", { exact: true }),
    dob,
  );
  flow.check(
    "register: the date of birth is described by its hint",
    "You must be 13 or older to create an account.",
    await description(dob),
  );
  const email = dialog.getByLabel("Email", { exact: true });
  flow.check(
    "register: Email's label row sits 6px above its control",
    "6px",
    await gapBetween(dialog.getByText("Email", { exact: true }).locator("xpath=.."), email),
  );
  await restoring(page, () =>
    flow.step("surfaces: shoot the register dialog's details", () =>
      shoot(page, "register-details", () => expect(dob).toBeVisible()),
    ),
  );

  // Kobalte gives the popover's panel `role="dialog"` too; the positioner
  // Popper wraps it in tells it from the register dialog.
  const panel = '[data-popper-positioner] [role="dialog"]';
  const uses = page.locator(panel);
  const opened = await holdOverlay(page, panel, "ui-enter", 0);
  await flow.step("register: open what the address is used for", async () => {
    await dialog.getByRole("button", { name: "What this address is used for" }).click();
    await expect(uses).toBeVisible();
  });
  fadesOnly(flow, "register's email popover", "open", await opened());
  const closed = await holdOverlay(page, panel, "ui-exit", 0.5);
  await flow.step("register: close what the address is used for", async () => {
    await page.keyboard.press("Escape");
    await expect(uses).toHaveCount(0);
    await expect(dob).toBeVisible();
  });
  fadesOnly(flow, "register's email popover", "close", await closed());
}

/**
 * The sign-in dialog, before anything is typed: its title alone and centred,
 * "Email or @handle" a plain `Field` label, "Lost your passkey?" under the
 * field a standalone link — `Button`'s `link` at `sm`, in the accent ink, no
 * underline until hovered, a 32px box centred in the body — and the footer
 * reading Cancel, then Continue.
 */
export async function signInLinkSurfaces(flow: Flow, page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Sign in to Musubi", exact: true });
  const identifier = dialog.getByLabel("Email or @handle");
  await expect(identifier).toBeVisible();
  await plainLabel(
    flow,
    "sign in: Email or @handle",
    dialog.getByText("Email or @handle", { exact: true }),
    identifier,
  );
  // No error line is up, so this is the standalone link, not the one inside a line.
  const link = dialog.getByRole("button", { name: "Lost your passkey?" });
  const proceed = dialog.getByRole("button", { name: "Continue" });
  flow.check(
    "sign in: the title sits alone in the header, centred",
    true,
    await titleCentred(dialog, dialog.getByRole("heading", { name: "Sign in to Musubi" })),
  );
  flow.check(
    "sign in: the title row sticks, with no line and no fade under it at rest",
    "sticky rgba(0, 0, 0, 0) 0",
    await titleRowAtRest(dialog.getByRole("heading", { name: "Sign in to Musubi" })),
  );
  flow.check(
    "sign in: the footer reads Cancel, then Continue",
    "Cancel | Continue",
    await footerRow(dialog.getByRole("button", { name: "Cancel", exact: true })),
  );
  await restoring(page, async () => {
    await page.mouse.move(0, 0);
    await settled(link);
    flow.check(
      "sign in: the standalone link has no underline at rest",
      "none",
      await computed(link, "text-decoration-line"),
    );
    flow.check(
      "sign in: the standalone link is the accent ink",
      await painted(link, "var(--ui-accent-ink)"),
      await computed(link, "color"),
    );
    flow.check(
      "sign in: the standalone link takes the small step at 500",
      await probedType(link, "text-ui-sm font-medium"),
      await type(link),
    );
    flow.check(
      "sign in: the standalone link is a 32px box",
      "32px",
      await computed(link, "height"),
    );
    const [linkBox, fieldBox, proceedBox] = await Promise.all([
      link.boundingBox(),
      identifier.boundingBox(),
      proceed.boundingBox(),
    ]);
    flow.check(
      "sign in: the standalone link sits centred under the field, above the footer",
      true,
      linkBox !== null &&
        fieldBox !== null &&
        proceedBox !== null &&
        linkBox.y > fieldBox.y + fieldBox.height &&
        linkBox.y + linkBox.height < proceedBox.y &&
        Math.abs(linkBox.x + linkBox.width / 2 - (fieldBox.x + fieldBox.width / 2)) <= 1,
    );
    await link.hover();
    await settled(link);
    flow.check(
      "sign in: the standalone link underlines under the pointer",
      "underline",
      await computed(link, "text-decoration-line"),
    );
    await page.mouse.move(0, 0);
    await flow.step("surfaces: shoot the sign-in dialog", () =>
      shoot(page, "sign-in", () => expect(link).toBeVisible()),
    );
  });
}

/**
 * A call site's busy `Button` while its wait is held: it reads the wait's own
 * label, is announced busy and unavailable but is not `disabled`, and still
 * holds focus. `what` starts each check's name, so two buttons' reads stay
 * apart. A call site that puts `disabled` back for the wait fails here.
 */
export async function busyButtonHeld(
  flow: Flow,
  button: Locator,
  label: string,
  what: string,
): Promise<void> {
  flow.check(
    `${what}: the button reads "${label}"`,
    label,
    ((await button.textContent()) ?? "").trim(),
  );
  flow.check(
    `${what}: the button is aria-busy`,
    "true",
    (await button.getAttribute("aria-busy")) ?? "",
  );
  flow.check(
    `${what}: the button is aria-disabled`,
    "true",
    (await button.getAttribute("aria-disabled")) ?? "",
  );
  flow.check(
    `${what}: the button is not disabled`,
    false,
    await button.evaluate((el) => (el as HTMLButtonElement).disabled),
  );
  flow.check(
    `${what}: the button keeps focus`,
    true,
    await button.evaluate((el) => el === document.activeElement),
  );
}

/**
 * A busy `Button`, pressed with the pointer and waiting: what
 * `busyButtonHeld` reads, plus dimmed, with the 20px orb before its label.
 * Shot under reduced motion, so the orb is one still frame.
 */
export async function busyButtonSurfaces(
  flow: Flow,
  page: Page,
  button: Locator,
  label: string,
): Promise<void> {
  // The orb's module loads on demand; until it lands a box holds its room.
  const orb = button.locator('canvas[aria-hidden="true"]');
  await expect(orb).toHaveCount(1);
  await busyButtonHeld(flow, button, label, "busy");
  flow.check(
    "busy: a pointer-pressed busy button is dimmed",
    "0.5",
    await computed(button, "opacity"),
  );
  flow.check("busy: one orb", 1, await orb.count());
  flow.check(
    "busy: the orb is 20px",
    "20px 20px",
    `${await computed(orb, "width")} ${await computed(orb, "height")}`,
  );
  await restoring(page, async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await flow.step("surfaces: shoot a busy button", () =>
      shoot(page, "busy-button", () => expect(orb).toHaveCount(1)),
    );
  });
}

/**
 * A link inside a sentence (`Button`'s `link` at `inline`, or an `<a>` wearing
 * its classes): underlined at rest 2px under the text, in its sentence's own
 * size and weight, in the accent ink. The sentence is the link's parent.
 * `what` starts each check's name.
 */
async function inlineLink(flow: Flow, what: string, link: Locator): Promise<void> {
  const sentence = link.locator("xpath=..");
  flow.check(
    `${what} is underlined at rest`,
    "underline",
    await computed(link, "text-decoration-line"),
  );
  flow.check(
    `${what}'s underline sits 2px under it`,
    "2px",
    await computed(link, "text-underline-offset"),
  );
  flow.check(
    `${what} takes its sentence's size and weight`,
    await type(sentence),
    await type(link),
  );
  flow.check(
    `${what} is the accent ink`,
    await painted(link, "var(--ui-accent-ink)"),
    await computed(link, "color"),
  );
}

/**
 * `/authorize`'s sign-in: "Create one" a link inside the sentence "No account
 * yet? Create one" — `Button`'s `link` at `inline`: no padding and no height
 * past its line, underlined at rest 2px under the text, in the sentence's own
 * size and weight, in the accent ink.
 */
export async function authorizeSignInSurfaces(flow: Flow, page: Page): Promise<void> {
  const link = page.getByRole("button", { name: "Create one" });
  const sentence = link.locator("xpath=..");
  await expect(link).toBeVisible();
  // The app's name leads at the display step, the panel's own heading
  // under it at the title step, and the panel draws no frame of its own.
  const client = page.getByRole("heading", { level: 1 });
  const heading = page.getByRole("heading", { name: "Sign in to Musubi", exact: true });
  flow.check(
    "authorize: the app's name is at the display step and 500",
    await probedType(client, "text-display font-medium"),
    await type(client),
  );
  flow.check("authorize: the app's name is 24px at 500", "24px 500", await type(client));
  flow.check("authorize: the panel's heading is 14px at 500", "14px 500", await type(heading));
  const panelPlace = heading.locator("xpath=../../..");
  flow.check(
    "authorize: the panel draws no frame",
    "0px",
    await computed(panelPlace, "border-top-width"),
  );
  await restoring(page, async () => {
    await page.mouse.move(0, 0);
    await settled(link);
    // A `<button>` stays one box at `display: inline` (Chromium computes
    // `inline-block`), so "no box" is no padding and no height past its line.
    flow.check("authorize: Create one has no padding", "0px 0px 0px 0px", await padding(link));
    flow.check(
      "authorize: Create one is one line of its sentence tall",
      await computed(sentence, "line-height"),
      await computed(link, "height"),
    );
    await inlineLink(flow, "authorize: Create one", link);
    await flow.step("surfaces: shoot /authorize's sign-in", () =>
      shootAuthorize(page, "authorize-sign-in", () => expect(link).toBeVisible()),
    );
  });
}

/**
 * Discover with nothing to suggest: "Search for someone" a link inside the
 * empty note's sentence, read as `/authorize`'s "Create one" is, and shot.
 */
export async function discoverEmptySurfaces(flow: Flow, page: Page): Promise<void> {
  const link = page.getByRole("link", { name: "Search for someone" });
  await expect(link).toBeVisible();
  await restoring(page, async () => {
    await page.mouse.move(0, 0);
    await settled(link);
    await inlineLink(flow, "discover: Search for someone", link);
    await flow.step("surfaces: shoot Discover's empty note", () =>
      shoot(page, "discover-empty", () => expect(link).toBeVisible()),
    );
  });
}

/**
 * `TotpView`'s setup panel, before the code is in: the two labels `Field`
 * cannot draw, the setup key's caption and the span over the code boxes, are
 * in the plain label's look, 6px above what they name. The code boxes are a
 * group named by their span, box 1 holds focus once the panel has opened after the
 * step-up, and on a phone the step drops its frame, so the row takes the
 * Settings card's whole column: recorded at 320 and 390px, and shot at 320.
 */
export async function totpSetupSurfaces(flow: Flow, page: Page): Promise<void> {
  const keyLabel = page.getByText("Or enter this setup key by hand", { exact: true });
  const codeLabel = page.getByText("Code from the app", { exact: true });
  const row = page.getByRole("group", { name: "Code from the app" });
  const firstBox = row.getByRole("textbox", { name: "Code from the app Digit 1" });
  await expect(codeLabel).toBeVisible();
  await expect(row).toBeVisible();
  await expect(firstBox).toBeFocused();
  flow.check(
    "totp: the six boxes are named after the label",
    6,
    await row.getByRole("textbox", { name: /^Code from the app Digit [1-6]$/ }).count(),
  );
  // The card's column: the viewport less `main`'s `px-4`, the card's 12px
  // below `md` (`Card padding="section"`) and its 1px edges. The boxes share
  // it at a gap of 4px to 8px, to 48px each (`OtpInput`'s geometry), so at
  // 320px each is over the 40px floor a 260px column gives.
  const widths = [
    { width: 320, column: "262px", box: "40.3px" },
    { width: 390, column: "332px", box: "48px" },
  ] as const;
  await restoring(page, async () => {
    for (const { width, column, box } of widths) {
      await page.setViewportSize({ width, height: 844 });
      await expect(primaryBar(page)).toBeVisible();
      const measured = async (target: Locator) =>
        `${Math.round((await target.evaluate((el) => el.getBoundingClientRect().width)) * 10) / 10}px`;
      flow.check(`totp: at ${width}px the code row is`, column, await measured(row));
      flow.check(`totp: at ${width}px each box is`, box, await measured(firstBox));
    }
    await flow.step("surfaces: shoot the authenticator setup on a 320px phone", () =>
      shoot(page, "totp-setup", () => expect(row).toBeVisible(), {
        widths: [{ width: 320, height: 844 }],
      }),
    );
  });
  await plainLabel(
    flow,
    "totp: the setup key's label",
    keyLabel,
    keyLabel.locator("xpath=following-sibling::*[1]"),
  );
  await plainLabel(
    flow,
    "totp: the code boxes' label",
    codeLabel,
    codeLabel.locator("xpath=following-sibling::*[1]"),
  );
}

/**
 * Settings → Security with `GET /passkeys` held: the passkey list's place is
 * `Skeleton`'s one row, in a region that says it is busy, under the heading
 * that has already drawn, rather than Settings' fallback for the whole tab.
 * The block paints the sunk well (`--muted`) and pulses, and stands still
 * under reduced motion. Shot at 390 and 1440px in both schemes. Returns the
 * block's height at the flow's own viewport, for the row that replaces it.
 */
export async function securityLoadingSurfaces(flow: Flow, page: Page): Promise<string> {
  const view = page.getByRole("heading", { name: "Passkeys", exact: true }).locator("xpath=../..");
  const region = view.locator(':scope > [aria-busy="true"]');
  // One block per width: the row is taller below `md`, so the placeholder
  // draws the one this width shows.
  const block = region.locator('[aria-hidden="true"]').filter({ visible: true });
  await expect(block).toBeVisible();
  const height = await computed(block, "height");
  flow.check("security loading: the list's place is busy", 1, await region.count());
  flow.check("security loading: one row's placeholder", 1, await block.count());
  flow.check(
    "security loading: the placeholder paints the sunk well",
    await painted(block, "var(--muted)"),
    await computed(block, "background-color"),
  );
  flow.check(
    "security loading: the placeholder takes a row's 8px corner",
    "8px",
    await computed(block, "border-top-left-radius"),
  );
  flow.check(
    "security loading: the placeholder pulses",
    "pulse",
    await computed(block, "animation-name"),
  );
  await restoring(page, async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    flow.check(
      "security loading: under reduced motion the placeholder stands still",
      "none",
      await computed(block, "animation-name"),
    );
  });
  // Shot under reduced motion: the pulse never ends, and `at()` waits for
  // every running animation to finish before a shot.
  await flow.step("surfaces: shoot Settings → Security while the list loads", () =>
    restoring(page, async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await shoot(page, "security-loading", () => expect(block).toBeVisible());
    }),
  );
  return height;
}

/** Where Settings → Security's session list and its sheet are shot: the narrowest phone, and the width the layout flips at. */
const SESSIONS_WIDTHS = [
  { width: 320, height: 844 },
  { width: 768, height: 1024 },
] as const;

/**
 * Settings → Security's session list (`@osn/auth-ui`'s `SessionsView`), with
 * this device and one other. This device's tag is the outline chip, its word
 * in the secondary ink on the hairline edge (DESIGN.md §Chips); at 320px
 * nothing scrolls sideways and each row's tag or Sign out sits under its
 * words. The panel is shot at 320 and 768px in both schemes, as
 * `security-sessions-<width>-<scheme>.png`.
 */
export async function sessionsSurfaces(flow: Flow, page: Page, panel: Locator): Promise<void> {
  const chip = panel.getByText("This device", { exact: true });
  // The sign-in's toast, gone before the shots, so it covers no row.
  await expect(page.locator("[data-toast-id]")).toHaveCount(0);
  flow.check(
    "sessions: This device's tag takes the secondary ink",
    await painted(chip, "var(--ui-ink-secondary)"),
    await computed(chip, "color"),
  );
  flow.check(
    "sessions: This device's tag is edged in the hairline",
    await painted(chip, "var(--ui-hairline)"),
    await computed(chip, "border-top-color"),
  );
  await restoring(page, async () => {
    for (const size of SESSIONS_WIDTHS) {
      await flow.step(`surfaces: shoot the session list at ${size.width}px`, async () => {
        for (const colorScheme of SCHEMES) {
          await at(page, size, colorScheme);
          await panel.scrollIntoViewIfNeeded();
          await page.mouse.move(0, 0);
          await panel.screenshot({
            path: resolve(SHOTS, `security-sessions-${size.width}-${colorScheme}.png`),
            animations: "disabled",
          });
        }
      });
      flow.check(
        `sessions: at ${size.width}px nothing scrolls sideways`,
        size.width,
        await page.evaluate(() => document.documentElement.scrollWidth),
      );
    }
    await at(page, SESSIONS_WIDTHS[0], "light");
    flow.check(
      "sessions: at 320px this device's tag sits under its words",
      true,
      await chip.evaluate((el) => {
        const words = el.closest("li")!.querySelector("span")!.getBoundingClientRect();
        return el.getBoundingClientRect().top >= words.bottom;
      }),
    );
  });
}

/**
 * The confirm sheet "Sign out everywhere else" opens: the title alone in its
 * header, its one line describing it, Cancel then the destructive action in
 * the footer, the action filled with the danger colour. Shot at 320 and 768px
 * in both schemes, as `security-sessions-sheet-<width>-<scheme>.png`.
 */
export async function sessionsSheetSurfaces(flow: Flow, page: Page, sheet: Locator): Promise<void> {
  const action = sheet.getByRole("button", { name: "Sign out everywhere else" });
  // No toast over the shots.
  await expect(page.locator("[data-toast-id]")).toHaveCount(0);
  flow.check(
    "sessions sheet: the title sits alone in the header, centred",
    true,
    await titleCentred(sheet, sheet.getByRole("heading", { level: 2 })),
  );
  flow.check(
    "sessions sheet: described by its one line",
    "Every other phone, computer and browser signed in to your account is signed out, and has to sign in again. This device stays signed in.",
    await sheet.evaluate((el) =>
      (el.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ")
        .trim(),
    ),
  );
  flow.check(
    "sessions sheet: the footer reads Cancel, then Sign out everywhere else",
    "Cancel | Sign out everywhere else",
    await footerRow(sheet.getByRole("button", { name: "Cancel", exact: true })),
  );
  flow.check(
    "sessions sheet: the action is filled with the danger colour",
    await painted(action, "var(--ui-danger)"),
    await computed(action, "background-color"),
  );
  await restoring(page, async () => {
    for (const size of SESSIONS_WIDTHS) {
      await flow.step(`surfaces: shoot the sessions sheet at ${size.width}px`, async () => {
        for (const colorScheme of SCHEMES) {
          await at(page, size, colorScheme);
          await expect(sheet).toBeVisible();
          await page.mouse.move(0, 0);
          await page.screenshot({
            path: resolve(SHOTS, `security-sessions-sheet-${size.width}-${colorScheme}.png`),
            animations: "disabled",
          });
        }
      });
    }
  });
}

/**
 * The security-event banner above the signed-in page, with its footer: a
 * headline per event, the sentence that ends in the same-tab link to
 * Settings → Security, underlined at rest in the accent ink, and the line
 * about Acknowledge. Shot at 320 and 768px in both schemes, as
 * `security-banner-<width>-<scheme>.png`. `link` is the footer's link.
 */
export async function securityBannerSurfaces(flow: Flow, page: Page, link: Locator): Promise<void> {
  const banner = link.locator("xpath=ancestor::div[contains(@class, 'bg-ui-warn')][1]");
  flow.check(
    "security banner: the link is underlined at rest",
    "underline",
    await computed(link, "text-decoration-line"),
  );
  flow.check(
    "security banner: the link takes the accent ink",
    await painted(link, "var(--ui-accent-ink)"),
    await computed(link, "color"),
  );
  await restoring(page, async () => {
    for (const size of SESSIONS_WIDTHS) {
      await flow.step(`surfaces: shoot the security banner at ${size.width}px`, async () => {
        for (const colorScheme of SCHEMES) {
          await at(page, size, colorScheme);
          await page.mouse.move(0, 0);
          await banner.screenshot({
            path: resolve(SHOTS, `security-banner-${size.width}-${colorScheme}.png`),
            animations: "disabled",
          });
        }
      });
      flow.check(
        `security banner: at ${size.width}px nothing scrolls sideways`,
        size.width,
        await page.evaluate(() => document.documentElement.scrollWidth),
      );
    }
  });
}

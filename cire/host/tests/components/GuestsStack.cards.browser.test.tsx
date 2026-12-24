import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { screen, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, changeRows } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  changeRows: {
    value: null as null | { markSeq: number; rows: { guestId: string; eventId: string | null }[] },
  },
}));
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
  fetchRsvpChangeRows: async () => changeRows.value,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-frames", () => ({
  FRAMES: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_FRAME_ID: "classic",
}));

import { GUESTS_300, HOUSEHOLDS_300 } from "../test-support/guests-300";
import {
  bringCard,
  cardFor,
  cardName,
  cardNumber,
  cards,
  editLine,
  everyFrame,
  expectPass,
  frames,
  FULL,
  loaded,
  onTop,
  panelTo,
  rect,
  render,
  saveBar,
  screenshotWindow,
  SIZES,
  tabStops,
  useGuestsStack,
  viewBar,
  virtual,
  whenStill,
} from "../test-support/guests-stack";
import { routeFetch } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";

useGuestsStack("cards", authFetch);

describe("the editor's cards draw near the screen", () => {
  const guestsOf = (h: number) => GUESTS_300.filter((g) => g.familyId === `fam_${h}`);

  const cardNodes = () => cards().reduce((n, c) => n + 1 + c.querySelectorAll("*").length, 0);

  function setField(field: HTMLInputElement, value: string) {
    field.value = value;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }

  async function barUp(): Promise<HTMLElement> {
    const bar = await vi.waitFor(() => {
      const found = saveBar();
      expect(found).not.toBeNull();
      return found!;
    });
    await Promise.all(bar.getAnimations().map((a) => a.finished));
    return bar;
  }

  function landed(field: HTMLElement, bar: HTMLElement) {
    const head = field.closest("[data-edit-card]")!.querySelector("[data-card-head]")!;
    return (
      rect(field).top >= rect(head).bottom - 1 &&
      rect(field).bottom <= rect(bar).top + 1 &&
      onTop(field)
    );
  }
  const where = (field: Element, bar: Element | null) =>
    `field ${rect(field).top}–${rect(field).bottom}, head ${
      rect(field.closest("[data-edit-card]")!.querySelector("[data-card-head]")!).bottom
    }, bar ${bar ? rect(bar).top : "none"}`;

  async function errorFarDown(h: number, g: number, field = "First name", value = "") {
    const target = await bringCard(h, 0);
    const fields = target.querySelectorAll<HTMLInputElement>(`input[aria-label='${field}']`);
    setField(fields[g]!, value);
    await barUp();
    const near = await bringCard(2, 0);
    near.querySelector<HTMLElement>("input[aria-label='Household name']")!.focus({
      preventScroll: true,
    });
    window.scrollTo(0, 0);
    await whenStill();
    expectPass(`fix ${h}: its card is not drawn from the top`, cardFor(h) === undefined);
  }

  for (const [width, height] of SIZES) {
    it(`at ${width}: draws a screen's worth of the 300 cards, before and after the first key`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      virtual[`edit ${width}`] = { households: cards().length, nodes: cardNodes() };
      expectPass(
        `edit near ${width}: the page is as long as the whole list`,
        document.documentElement.scrollHeight > 20 * innerHeight,
      );
      for (const when of ["at first", "after the first key"] as const) {
        if (when !== "at first") {
          setField(
            cards()[0]!.querySelector<HTMLInputElement>("input[aria-label='First name']")!,
            "Adaeze",
          );
          await barUp();
          await whenStill();
        }
        expectPass(
          `edit near ${width} ${when}: at most 30 cards are drawn`,
          cards().length > 2 && cards().length <= 30,
          `${cards().length}`,
        );
        expectPass(
          `edit near ${width} ${when}: fewer than 4,000 elements are drawn`,
          cardNodes() < 4000,
          `${cardNodes()}`,
        );
      }
    });

    it(`at ${width}: Tab walks on from the last card drawn`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      await bringCard(100, 0);
      const last = cards().reduce((a, b) => (cardNumber(b) > cardNumber(a) ? b : a));
      const n = cardNumber(last);
      tabStops(last).at(-1)!.focus({ preventScroll: true });
      await frames();
      expectPass(`edit tab ${width}: focus draws the next card`, cardFor(n + 1) !== undefined);
      await userEvent.keyboard("{Tab}");
      await frames();
      expectPass(
        `edit tab ${width}: Tab lands in the next card`,
        document.activeElement?.closest("[data-edit-card]") === cardFor(n + 1),
        `${cardName(document.activeElement?.closest("[data-edit-card]") ?? document.body)} after ${n}`,
      );
    });

    it(`at ${width}: Shift+Tab walks back from the first card drawn`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      await bringCard(150, 0);
      const first = cards().reduce((a, b) => (cardNumber(b) < cardNumber(a) ? b : a));
      const n = cardNumber(first);
      first
        .querySelector<HTMLElement>("input[aria-label='Household name']")!
        .focus({ preventScroll: true });
      await frames();
      expectPass(
        `edit shift-tab ${width}: focus draws the card before`,
        cardFor(n - 1) !== undefined,
      );
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames();
      expectPass(
        `edit shift-tab ${width}: Shift+Tab lands in the card before`,
        document.activeElement?.closest("[data-edit-card]") === cardFor(n - 1),
        `${cardName(document.activeElement?.closest("[data-edit-card]") ?? document.body)} before ${n}`,
      );
    });
  }

  it("at 1280: Add household from the top hands focus to the new card's name, on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await userEvent.click(within(viewBar()).getByRole("button", { name: "Add household" }));
    const field = await vi.waitFor(() => {
      const el = document.activeElement as HTMLElement | null;
      expect(el?.getAttribute("aria-label")).toBe("Household name");
      return el!;
    });
    const bar = await barUp();
    await whenStill();
    const added = field.closest("[data-edit-card]");
    expectPass(
      "add: focus is in the new card",
      added !== null &&
        field.isConnected &&
        added.textContent?.includes("code minted on save") === true,
    );
    expectPass(
      "add: its name sits between the stack's foot and the save bar",
      document.activeElement === field &&
        rect(field).top >= rect(viewBar()).bottom - 1 &&
        rect(field).bottom <= rect(bar).top + 1 &&
        onTop(field),
      where(field, bar),
    );
  });

  it("at 1280: keeps a card whose event-name popover is open drawn, and gives focus back to its head", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(100, 0);
    const head = await vi.waitFor(() => {
      const found = host.querySelector<HTMLButtonElement>(
        "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
      );
      expect(found).not.toBeNull();
      return found!;
    });
    head.click();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    const from = scrollY;
    window.scrollBy(0, 20 * innerHeight);
    await whenStill();
    expectPass("edit popover: the page moved", scrollY - from > 10 * innerHeight);
    expectPass("edit popover: its head is still drawn", head.isConnected);
    expectPass("edit popover: it is still open", screen.queryByRole("dialog") !== null);
    const away = scrollY;
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass(
      "edit popover: closing gives focus back to its head",
      document.activeElement === head,
      `focus on ${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label") ?? ""}`,
    );
    await frames(2);
    expectPass(
      "edit popover: giving focus back leaves the page where it was",
      scrollY === away,
      `${away} → ${scrollY}`,
    );
  });

  it("at 1280: puts a card's sideways scroll back when it is drawn again", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(120, 0);
    const box = host.querySelector<HTMLElement>("section")!;
    box.scrollLeft = 160;
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("[data-head-strip]")!.scrollLeft).toBe(160),
    );
    for (let i = 0; i < 40 && box.isConnected; i += 1) {
      window.scrollBy(0, innerHeight);
      await frames(2);
    }
    expectPass("sideways: the card left the page", !box.isConnected);
    const again = await bringCard(120, 0);
    expectPass(
      "sideways: its table is scrolled where it was",
      again.querySelector("section")!.scrollLeft === 160,
      `${again.querySelector("section")!.scrollLeft}`,
    );
    expectPass(
      "sideways: its head strip is scrolled where it was",
      again.querySelector("[data-head-strip]")!.scrollLeft === 160,
      `${again.querySelector("[data-head-strip]")!.scrollLeft}`,
    );
  });

  it("at 1280: reads which event names are cut short from a card still drawn", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await vi.waitFor(() =>
      expect(document.querySelector("[data-head-strip] button[data-event-head]")).not.toBeNull(),
    );
    await bringCard(40, 0);
    expectPass("heads: the first card is no longer drawn", cardFor(0) === undefined);
    const main = document.querySelector<HTMLElement>("main")!;
    await page.viewport(3840, 800);
    main.style.setProperty("--shell-measure", "3800px");
    try {
      const fits = () =>
        [...document.querySelectorAll<HTMLElement>("[data-event-head]")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        );
      await vi.waitFor(() => expect(fits()).toBe(true));
      await vi.waitFor(() =>
        expect(document.querySelector("[data-head-strip] button[data-event-head]")).toBeNull(),
      );
      expectPass(
        "heads: every head drawn is plain once all fit",
        document.querySelector("[data-head-strip] button[data-event-head]") === null &&
          document.querySelector("[data-head-strip] span[data-event-head]") !== null,
      );
    } finally {
      main.style.removeProperty("--shell-measure");
    }
  });

  for (const [width, height] of SIZES) {
    it(`at ${width}: Fix 1 error draws the card with the error and focuses its field, on screen`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      await errorFarDown(150, 0);
      const fix = screen.getByRole("button", { name: "Fix 1 error" });
      expectPass(
        `fix ${width}: the bar says why Save waits`,
        fix.closest(".fixed")?.textContent?.includes("Fix 1 error before saving.") === true,
      );
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.dataset.theme = theme;
        await frames();
        await screenshotWindow(`edit-fix-errors-${width}-${theme}`);
        const ground = backdrop(fix);
        const ratio = contrastRatio(over(getComputedStyle(fix).color, ground), ground)!;
        expectPass(
          `fix ${width}: the danger ink reads on the save bar, ${theme}`,
          ratio >= WCAG_TEXT_MIN,
          `${ratio}`,
        );
        await userEvent.keyboard("{Shift}");
        fix.focus();
        await frames();
        const style = getComputedStyle(fix);
        const probe = document.createElement("span");
        probe.style.color = "var(--focus)";
        document.body.append(probe);
        const focusInk = getComputedStyle(probe).color;
        probe.remove();
        expectPass(
          `fix ${width}: the focused button draws the 2px focus ring at a 2px offset, ${theme}`,
          fix.matches(":focus-visible") &&
            style.outlineStyle === "solid" &&
            style.outlineWidth === "2px" &&
            style.outlineOffset === "2px" &&
            style.outlineColor === focusInk,
          `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} offset ${style.outlineOffset}; weight ${style.fontWeight}; underline offset ${style.textUnderlineOffset}`,
        );
        expectPass(
          `fix ${width}: the button is regular weight like the words round it, ${theme}`,
          style.fontWeight === "400",
          style.fontWeight,
        );
        await screenshotWindow(`edit-fix-errors-focus-${width}-${theme}`);
        fix.blur();
        await frames();
      }
      delete document.documentElement.dataset.theme;
      await userEvent.click(fix);
      const field = await vi.waitFor(() => {
        const el = document.activeElement as HTMLElement | null;
        expect(el?.getAttribute("aria-invalid")).toBe("true");
        return el!;
      });
      await whenStill();
      expectPass(
        `fix ${width}: focus is in household 150's card`,
        field.closest("[data-edit-card]") === cardFor(150) &&
          field.getAttribute("aria-label") === "First name",
      );
      const bar = saveBar()!;
      expectPass(
        `fix ${width}: the field is on screen, clear of its head and the bar`,
        landed(field, bar),
        where(field, bar),
      );
    });
  }

  for (const width of [390, 1280, 1920, 3440]) {
    it(`at ${width}: the save bar's words and buttons stand in the panel's column`, async () => {
      await page.viewport(width, 900);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      setField(cards()[0]!.querySelector<HTMLInputElement>("input[aria-label='Nickname']")!, "Bee");
      const bar = await barUp();
      const panel = rect(document.querySelector('[class*="@container/panel"]')!);
      const words = rect(within(bar).getByText("You have unsaved changes."));
      const last = rect(within(bar).getByRole("button", { name: "Save changes" }));
      expectPass(
        `save bar ${width}: it starts and ends with the panel`,
        Math.abs(words.left - panel.left) <= 1 &&
          (width === 390 ? last.right <= panel.right + 1 : Math.abs(last.right - panel.right) <= 1),
        `words ${words.left}, last ${last.right}, panel ${panel.left}–${panel.right}`,
      );
      expectPass(
        `save bar ${width}: its ground still runs the window's width`,
        rect(bar).left === 0 && rect(bar).width === document.documentElement.clientWidth,
      );
    });
  }

  const columnOf = (bar: HTMLElement) => {
    const panel = rect(document.querySelector('[class*="@container/panel"]')!);
    const words = rect(within(bar).getByText(/You have unsaved changes\.|before saving\./));
    const last = rect(within(bar).getByRole("button", { name: "Save changes" }));
    return {
      panel: [Math.round(panel.left), Math.round(panel.right)],
      bar: [Math.round(words.left), Math.round(last.right)],
    };
  };

  it("at 2200: the save bar follows the panel when the sidebar moves it without resizing it", async () => {
    await page.viewport(2200, 900);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    setField(cards()[0]!.querySelector<HTMLInputElement>("input[aria-label='Nickname']")!, "Bee");
    const bar = await barUp();
    const open = columnOf(bar);
    expect(open.bar, "beside an open sidebar").toEqual(open.panel);
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await expect.poll(() => rect(document.querySelector("[data-rail]")!).width).toBeLessThan(50);
    await whenStill();
    const collapsed = columnOf(bar);
    expect(collapsed.bar, "beside the icons").toEqual(collapsed.panel);
    expect(open.panel[0]! - collapsed.panel[0]!).toBeGreaterThan(50);
    localStorage.clear();
  });

  it("at 1920: the events editor's save bar stands in the panel's column too", async () => {
    await page.viewport(1920, 900);
    render({ module: "events", sub: "edit" });
    const add = await screen.findByRole("button", { name: /^Add (an )?event/ });
    await userEvent.click(add);
    const bar = await barUp();
    await whenStill();
    const stands = columnOf(bar);
    expect(stands.bar).toEqual(stands.panel);
  });

  it("at 1280×400: Fix 1 error on the last guest of a tall card shows that guest, not the card's top", async () => {
    await page.viewport(1280, 400);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const last = guestsOf(154).length - 1;
    await errorFarDown(154, last);
    await userEvent.click(screen.getByRole("button", { name: "Fix 1 error" }));
    const field = await vi.waitFor(() => {
      const el = document.activeElement as HTMLElement | null;
      expect(el?.getAttribute("aria-invalid")).toBe("true");
      return el!;
    });
    await whenStill();
    const host = cardFor(154)!;
    expectPass(
      "fix tall: the card is taller than the room under the stack",
      rect(host).height > innerHeight - editLine(host),
      `${rect(host).height}`,
    );
    const names = host.querySelectorAll("input[aria-label='First name']");
    expectPass("fix tall: focus is on the last guest's first name", field === names[last]);
    const bar = saveBar()!;
    expectPass(
      "fix tall: the field is on screen, clear of its head and the bar",
      landed(field, bar),
      where(field, bar),
    );
  });

  it("at 1280: Fix 1 error on an address alone takes focus to the Email field, on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await errorFarDown(152, 0, "Email", "not an address");
    await userEvent.click(screen.getByRole("button", { name: "Fix 1 error" }));
    const field = await vi.waitFor(() => {
      const el = document.activeElement as HTMLElement | null;
      expect(el?.getAttribute("aria-invalid")).toBe("true");
      return el!;
    });
    await whenStill();
    expectPass(
      "fix email: focus is on the Email field in household 152's card",
      field.closest("[data-edit-card]") === cardFor(152) &&
        field.getAttribute("aria-label") === "Email",
      `focus on ${field.getAttribute("aria-label")}`,
    );
    const bar = saveBar()!;
    expectPass(
      "fix email: the field is on screen, clear of its head and the bar",
      landed(field, bar),
      where(field, bar),
    );
  });

  it("at 1280: leaves focus where it was when the host scrolls as Fix 1 error brings the card", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await errorFarDown(150, 0);
    const before = document.activeElement;
    screen.getByRole("button", { name: "Fix 1 error" }).click();
    for (let i = 0; i < 120 && cardFor(150) === undefined; i += 1) await frames(1);
    const card = cardFor(150);
    expectPass("fix scrolled away: the card is drawn on the way", card !== undefined);
    document.documentElement.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, bubbles: true }),
    );
    window.scrollBy(0, -100);
    const top = rect(card!).top;
    await whenStill();
    const focused = document.activeElement;
    expectPass(
      "fix scrolled away: focus stays where it was",
      focused === before,
      `focus on ${focused?.getAttribute("aria-label")} in ${cardName(
        focused?.closest("[data-edit-card]") ?? document.body,
      )}`,
    );
    const now = cardFor(150);
    expectPass(
      "fix scrolled away: the page stays where the host took it",
      now !== undefined && Math.abs(rect(now).top - top) <= 1,
      `${now ? rect(now).top : "not drawn"} vs ${top}`,
    );
  });

  it.each([
    ["with", "auto"],
    ["without", "none"],
  ])(
    "at 1280×400, %s the browser's scroll anchoring: holds a card under the stack still as it gains and loses a guest",
    async (_how, anchoring) => {
      await page.viewport(1280, 400);
      const style = document.head.appendChild(document.createElement("style"));
      onTestFinished(() => style.remove());
      if (anchoring === "none") style.textContent = "* { overflow-anchor: none !important; }";
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      const h = HOUSEHOLDS_300.findIndex(
        (x, i) =>
          i >= 100 &&
          x.guestCount >= 3 &&
          GUESTS_300.some((g) => g.familyId === x.familyId && g.emailSource === "guest"),
      );
      let host = await bringCard(h, 0);
      const addGuest = () => within(host).getByRole("button", { name: "Add guest" });
      window.scrollTo(0, scrollY + rect(addGuest()).bottom - (innerHeight - 40));
      await whenStill();
      host = cardFor(h)!;
      expectPass("grow: the card's top is under the stack", rect(host).top < editLine(host) - 1);
      const lastRow = () => [...host.querySelectorAll("tbody > tr")].at(-1)!;
      for (const step of ["add", "remove"] as const) {
        const y = scrollY;
        const top = rect(host).top;
        const end = rect(lastRow()).bottom;
        if (step === "add") addGuest().click();
        else within(host).getByRole("button", { name: "Remove guest" }).click();
        flush();
        const moved: string[] = [];
        for (let i = 0; i < 13; i += 1) {
          const blank = [
            ...host.querySelectorAll<HTMLInputElement>("input[aria-label='First name']"),
          ].find((f) => f.value === "");
          const rowTop = blank ? rect(blank.closest("tr")!).top - end : 0;
          const line = document.querySelector("[data-no-event-count]")!;
          const room = step === "add" ? rect(line.nextElementSibling!).top - rect(line).top : 0;
          moved.push(`${scrollY - y - room}/${rect(host).top - top}/${Math.round(rowTop)}`);
          if (i < 12) await frames(1);
        }
        expectPass(
          `grow ${step}: the page scrolls by the count line's room alone, the card holds still, and a new row starts where the last ended`,
          moved.every((m) => m === "0/0/0"),
          `household ${h}; page/card/new row per frame: ${moved.join(", ")}`,
        );
        await whenStill();
      }
    },
  );

  for (const how of ["Undo", "Discard changes"] as const) {
    it(`at 1280: holds the card at the stack's foot when ${how} puts back a household far above`, async () => {
      await page.viewport(1280, 800);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      const ten = await bringCard(10, 0);
      within(ten).getByRole("button", { name: "Delete household" }).click();
      await vi.waitFor(() => expect(cardFor(10)).toBeUndefined());
      const reader = await bringCard(200, 40);
      const top = rect(reader).top;
      expectPass(`${how} far: household 10 is not drawn`, cardFor(10) === undefined);
      screen.getByRole("button", { name: how }).click();
      const moved: number[] = [];
      for (let i = 0; i < 13; i += 1) {
        moved.push(
          reader.isConnected ? Math.round((rect(reader).top - top) * 10) / 10 : Number.NaN,
        );
        if (i < 12) await frames(1);
      }
      expectPass(
        `${how} far: the card at the stack's foot held, that frame and every frame after`,
        moved.every((m) => Math.abs(m) <= 1),
        moved.join(", "),
      );
    });
  }

  it("at 1280: holds the card at the stack's foot as the household just above it is deleted and put back", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await bringCard(200, 40);
    const holds = async (step: string, act: () => void) => {
      const top = rect(cardFor(200)!).top;
      const stop = everyFrame(() => {
        const reader = cardFor(200);
        return reader ? rect(reader).top - top : Number.NaN;
      });
      await frames(1);
      act();
      await frames(13);
      const moved = stop();
      expectPass(
        `next above, ${step}: the card at the stack's foot held, that frame and every frame after`,
        moved.every((m) => Math.abs(m) <= 1),
        moved.join(", "),
      );
    };
    for (const round of ["one width", "narrowed between"] as const) {
      const above = cardFor(199);
      expectPass(`next above, ${round}: household 199 is drawn`, above !== undefined);
      await holds(`${round}, delete`, () =>
        within(above!).getByRole("button", { name: "Delete household" }).click(),
      );
      await barUp();
      await whenStill();
      if (round === "narrowed between") {
        await panelTo(36 * 16 - 1);
        await whenStill();
      }
      await holds(`${round}, undo`, () => screen.getByRole("button", { name: "Undo" }).click());
      expectPass(`next above, ${round}: household 199 is back`, cardFor(199) !== undefined);
      await whenStill();
    }
  });

  it("at 1280: holds the card at the stack's foot when Reload and keep my edits puts in a household far above", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await bringCard(200, 40);
    setField(
      cardFor(200)!.querySelector<HTMLInputElement>("input[aria-label='Household name']")!,
      "Renamed 200",
    );
    await barUp();
    const newcomer = {
      familyId: "fam_new",
      publicId: "NEWX-KITE-999",
      familyName: "Newcomer 999",
    };
    const sixth = GUESTS_300.findIndex((g) => g.familyId === "fam_5");
    routeFetch(authFetch, {
      ...FULL,
      head: "rev_2",
      guests: [
        ...GUESTS_300.slice(0, sixth),
        { ...GUESTS_300[0]!, ...newcomer, guestId: "g_new" },
        ...GUESTS_300.slice(sixth),
      ],
      households: [
        ...HOUSEHOLDS_300.slice(0, 5),
        { ...HOUSEHOLDS_300[0]!, ...newcomer },
        ...HOUSEHOLDS_300.slice(5),
      ],
    });
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: unknown, init?: unknown) =>
      String(input).includes("/changes/preview")
        ? new Response(JSON.stringify({ reason: "stale_draft", error: "Stale" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          })
        : routed(input, init),
    );
    screen.getByRole("button", { name: "Save changes" }).click();
    const reload = await vi.waitFor(() =>
      screen.getByRole("button", { name: "Reload and keep my edits" }),
    );
    const before = cardFor(200)!;
    const top = rect(before).top;
    reload.click();
    const moved: number[] = [];
    let after = -1;
    for (let i = 0; i < 120 && (after < 0 || i - after < 12); i += 1) {
      await frames(1);
      const now = cardFor(200);
      moved.push(now ? Math.round((rect(now).top - top) * 10) / 10 : Number.NaN);
      if (after < 0 && now !== before) after = i;
    }
    expectPass("reload far: the rows were read again", after >= 0);
    expectPass(
      "reload far: the list holds the household added",
      /of 301;/.test(screen.queryByText(/^Showing households /)?.textContent ?? ""),
    );
    expectPass(
      "reload far: the card at the stack's foot held, every frame",
      moved.every((m) => Math.abs(m) <= 1),
      moved.join(", "),
    );
  });

  it("at 1280: draws a card scrolled sideways unscrolled after Reload and keep my edits", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(200, 40);
    host.querySelector<HTMLElement>("section")!.scrollLeft = 160;
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("[data-head-strip]")!.scrollLeft).toBe(160),
    );
    setField(
      host.querySelector<HTMLInputElement>("input[aria-label='Household name']")!,
      "Renamed 200",
    );
    await barUp();
    routeFetch(authFetch, { ...FULL, head: "rev_2" });
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: unknown, init?: unknown) =>
      String(input).includes("/changes/preview")
        ? new Response(JSON.stringify({ reason: "stale_draft", error: "Stale" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          })
        : routed(input, init),
    );
    screen.getByRole("button", { name: "Save changes" }).click();
    const reload = await vi.waitFor(() =>
      screen.getByRole("button", { name: "Reload and keep my edits" }),
    );
    reload.click();
    const again = await vi.waitFor(() => {
      const now = cardFor(200);
      expect(now).toBeDefined();
      expect(now).not.toBe(host);
      return now!;
    });
    await whenStill();
    const box = again.querySelector<HTMLElement>("section")!;
    const strip = again.querySelector<HTMLElement>("[data-head-strip]")!;
    expectPass(
      "reload sideways: the card's table is drawn unscrolled",
      box.scrollLeft === 0,
      `${box.scrollLeft}`,
    );
    expectPass(
      "reload sideways: its head strip is drawn unscrolled",
      strip.scrollLeft === 0,
      `${strip.scrollLeft}`,
    );
  });

  it("at 1280: closes the list up over a card deleted mid-list", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(150, 40);
    const top = rect(host).top;
    const remove = within(host).getByRole("button", { name: "Delete household" });
    remove.focus();
    remove.click();
    await vi.waitFor(() => expect(cardFor(150)).toBeUndefined());
    await whenStill();
    const next = cardFor(151);
    expectPass("delete: the next card is drawn", next !== undefined);
    expectPass(
      "delete: the next card takes the deleted card's place",
      next !== undefined && Math.abs(rect(next).top - top) <= 1,
      `${next ? rect(next).top : "none"} vs ${top}`,
    );
  });

  it("at 1280: draws every card for print, none over another", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await commands.emulateMedia({ media: "print" });
    try {
      window.dispatchEvent(new Event("beforeprint"));
      await frames();
      const rows = cards().toSorted((a, b) => rect(a).top - rect(b).top);
      expectPass("edit print: every card is drawn", rows.length === 300, `${rows.length}`);
      expectPass(
        "edit print: no card lies over the one before",
        rows.slice(1).every((c, i) => rect(c).top >= rect(rows[i]!).bottom - 1),
      );
      const gaps = rows.slice(1).map((c, i) => Math.round(rect(c).top - rect(rows[i]!).bottom));
      expectPass(
        "edit print: each card starts 24px below the one before",
        gaps.every((g) => Math.abs(g - 24) <= 1),
        [...new Set(gaps)].join(", "),
      );
    } finally {
      window.dispatchEvent(new Event("afterprint"));
      await commands.emulateMedia({ media: null });
    }
    await whenStill();
    expectPass(
      "edit print: a screen's worth again after",
      cards().length <= 30,
      `${cards().length}`,
    );
  });

  it("at 1280: does not jump as the page scrolls up three windows from the end of the cards", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    const line = editLine(cards()[0]!);
    const reader = cards().find((c) => rect(c).top <= line + 1 && rect(c).bottom > line + 1);
    expectPass("edit scroll up: a card is across the stack's foot", reader !== undefined);
    tabStops(reader!).at(-1)!.focus({ preventScroll: true });
    await frames();
    const top = rect(reader!).top;
    window.scrollBy(0, -3 * innerHeight);
    const moved: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      await frames(1);
      moved.push(
        reader!.isConnected ? Math.round((rect(reader!).top - top) * 10) / 10 : Number.NaN,
      );
    }
    expectPass(
      "edit scroll up: the card at the stack's foot moved by three windows' height, every frame",
      moved.every((m) => Math.abs(m - 3 * innerHeight) <= 1),
      moved.join(", "),
    );
  });

  it("at 1280: keeps the card at the stack's foot on every frame as the panel crosses its narrow line, both ways", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await bringCard(120, 60);
    for (const [target, layout] of [
      [36 * 16 - 1, "narrow"],
      [37 * 16 + 1, "wide"],
    ] as const) {
      const card = cardFor(120);
      expectPass(`edit place ${layout}: household 120 is drawn`, card !== undefined);
      const offset = rect(card!).top - editLine(card!);
      const stop = everyFrame(() => {
        const now = cardFor(120);
        return now ? rect(now).top - editLine(now) - offset : Number.NaN;
      });
      await frames(1);
      await panelTo(target);
      await whenStill();
      const moved = stop();
      expectPass(
        `edit place ${layout}: the panel crossed the line`,
        Math.abs(rect(document.querySelector(".\\@container\\/panel")!).width - target) < 1,
      );
      expectPass(
        `edit place ${layout}: the card at the stack's foot held, every frame`,
        moved.length > 0 && moved.every((m) => Math.abs(m) <= 1),
        moved.join(", "),
      );
    }
  });

  it("at 1280: names the cards drawn and how many there are, for a screen reader", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const line = () => screen.queryByText(/^Showing households /);
    const read = () => {
      const m = /^Showing households (\d+)–(\d+) of (\d+); scroll or Tab for more$/.exec(
        line()?.textContent?.trim() ?? "",
      );
      return m ? { first: Number(m[1]), last: Number(m[2]), of: Number(m[3]) } : null;
    };
    const check = (label: string) => {
      const got = read();
      const numbers = cards().map(cardNumber);
      expectPass(
        `edit range ${label}: names the cards drawn, of all 300`,
        got !== null &&
          got.of === 300 &&
          got.first === Math.min(...numbers) + 1 &&
          got.last === Math.max(...numbers) + 1,
        `${line()?.textContent ?? "no line"} for ${Math.min(...numbers)}–${Math.max(...numbers)}`,
      );
      return got;
    };
    const top = check("at the top");
    expectPass(
      "edit range: is read in place, not announced",
      line() !== null && line()!.closest("[aria-live], [role=status], [role=alert]") === null,
    );
    window.scrollBy(0, 5 * innerHeight);
    await whenStill();
    const later = check("after a scroll");
    expectPass(
      "edit range: changes as the page scrolls",
      later !== null && later.first !== top?.first,
    );
  });
});

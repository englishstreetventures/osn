import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { screen, within } from "@tools/solid-testing";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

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

import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { deferred } from "../test-support/deferred";
import { GUESTS_300, RSVPS_300 } from "../test-support/guests-300";
import {
  accessibilityTree,
  at,
  bringHousehold,
  cssPx,
  drawn,
  EMPTY_CUSTOMISATION,
  expectPass,
  frames,
  FULL,
  household,
  layers,
  LIMIT,
  loaded,
  nameOf,
  numberOf,
  onTop,
  panelTo,
  reachable,
  rect,
  render,
  screenshotWindow,
  scrollMid,
  SIZES,
  TABS,
  tipPanel,
  useGuestsStack,
  viewBar,
  wait,
  whenStill,
} from "../test-support/guests-stack";
import { movementFault, readHeld } from "../test-support/movement";
import { topBar } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { rangeTotal, revealWhere } from "../test-support/reveal";

useGuestsStack("stack", authFetch);

describe("the stuck stack on Guests", () => {
  for (const [width, height] of [...SIZES, [1400, 800]] as const) {
    const compact = width === 390;
    const limit = width === 390 ? LIMIT[390] : LIMIT[1280];
    for (const [sub, label] of width === 1400 ? [["rsvps", "RSVPs"] as const] : TABS) {
      it(`${label} at ${width}: the layers meet and fit under ${limit}px`, async () => {
        await page.viewport(width, height);
        render({ module: "guests", sub });
        await loaded(sub);
        await scrollMid(sub);
        const stack = layers(sub, compact);
        for (const layer of stack) {
          expectPass(`${label} ${width}: ${layer.name} holds`, layer.el !== undefined);
        }
        for (let i = 1; i < stack.length; i += 1) {
          const above = rect(stack[i - 1]!.el!).bottom;
          const top = rect(stack[i]!.el!).top;
          expectPass(
            `${label} ${width}: ${stack[i]!.name} meets the ${stack[i - 1]!.name}`,
            Math.abs(top - above) <= 1,
            `${top} vs ${above}`,
          );
          expectPass(`${label} ${width}: ${stack[i]!.name} is on top`, onTop(stack[i]!.el!));
        }
        const total = rect(stack.at(-1)!.el!).bottom;
        expectPass(
          `${label} ${width}: the stack is inside its limit`,
          total <= limit,
          `${total}px`,
        );
        if (sub === "list") {
          const bar = stack.at(-1)!.el!;
          expectPass(
            `${label} ${width}: the household bar is its declared height`,
            Math.abs(rect(bar).height - cssPx("var(--hh-bar-h)")) <= 0.5,
          );
        }
        if (sub === "edit") {
          const head = stack.at(-1)!.el!;
          const declared = cssPx("calc(var(--card-head-h) + var(--head-strip-h) + 1px)");
          expectPass(
            `${label} ${width}: the card header is its declared height`,
            Math.abs(rect(head).height - declared) <= 0.5,
          );
        }
        for (const theme of ["light", "dark"] as const) {
          document.documentElement.dataset.theme = theme;
          await frames();
          await screenshotWindow(`${sub}-${width}-scrolled-${theme}`);
        }
      });
    }

    it(`at ${width}: --chrome-h is the top bar's height`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      expectPass(
        `chrome ${width}: --chrome-h is the top bar`,
        Math.abs(cssPx("var(--chrome-h)") - rect(topBar()).height) <= 0.5,
      );
    });

    it(`Households at ${width}: the bar that holds is the household on screen`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const k = 120;
      const group = await bringHousehold(k, 60);
      const ownBar = group.querySelector("[data-household-bar]")!;
      const under2 = compact
        ? rect(viewBar()).bottom
        : rect(document.querySelector("[data-head-strip]")!).bottom;
      const held = at(document.querySelectorAll("[data-household-bar]"), under2);
      expectPass(
        `Households ${width}: the held bar is household k's`,
        held === ownBar,
        nameOf(group),
      );
      expectPass(`Households ${width}: the held bar is painted`, onTop(ownBar));
      const earlier = drawn()
        .filter((g) => numberOf(g) < k)
        .map((g) => g.querySelector("[data-household-bar]")!);
      expectPass(
        `Households ${width}: no earlier household bar shows`,
        earlier.every((bar) => rect(bar).bottom <= under2 + 1),
      );
    });

    it(`at ${width}: a focused control deep in the list is not left under the stack`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "rsvps" });
      await loaded("rsvps");
      await scrollMid();
      const foot = rect(layers("rsvps", compact).at(-1)!.el!).bottom;
      const buttons = [
        ...document.querySelectorAll<HTMLButtonElement>("button[aria-label*=' reply for ']"),
      ];
      const target = buttons.find((b) => rect(b).top > foot + 100)!;
      expectPass(`focus ${width}: a button below the stack`, target !== undefined);
      window.scrollTo(0, scrollY + rect(target).top - (foot - 20));
      await frames();
      expectPass(`focus ${width}: the button is under the stack`, rect(target).top < foot);
      target.focus();
      await frames();
      expectPass(
        `focus ${width}: the focused button is below the stack`,
        rect(target).top >= foot - 1,
      );
      expectPass(`focus ${width}: the focused button is painted`, onTop(target));
    });

    it(`at ${width}: the household list's focus clears its bar and head strip`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      await scrollMid("list");
      const stackFoot = () => rect(layers("list", compact).at(-1)!.el!).bottom;
      const foot = stackFoot();
      const switches = [...document.querySelectorAll<HTMLElement>("[role=switch]")];
      const target = switches.find((el) => rect(el.closest("label")!).top > foot + 100)!;
      expectPass(`households focus ${width}: a switch below the stack`, target !== undefined);
      const label = target.closest("label")!;
      window.scrollTo(0, scrollY + rect(label).top - (foot - 10));
      await frames();
      expectPass(
        `households focus ${width}: the switch is under the stack`,
        rect(label).top < foot,
      );
      target.focus();
      await frames();
      const held = layers("list", compact).at(-1)!.el;
      expectPass(
        `households focus ${width}: the focused switch is below the stack`,
        held !== undefined ? rect(label).top >= rect(held).bottom - 1 : rect(label).top >= foot - 1,
      );
    });
  }

  it(`at 390: nothing on RSVPs or Households scrolls sideways`, async () => {
    await page.viewport(390, 844);
    for (const sub of ["rsvps", "list"] as const) {
      const view = render({ module: "guests", sub });
      await loaded(sub);
      const places = sub === "list" ? (["top", "end"] as const) : (["top"] as const);
      for (const place of places) {
        if (place === "end") {
          window.scrollTo(0, document.documentElement.scrollHeight);
          await whenStill();
        }
        const lists = [
          ...document.querySelectorAll<HTMLElement>(
            '[role=group] ul, ul[aria-label^="Replies"], [role=group] li, ul[aria-label^="Replies"] > li',
          ),
        ];
        const where = place === "top" ? "" : ` at the ${place}`;
        expectPass(
          `phone ${sub}${where}: no list is wider than its box`,
          lists.length > 0 && lists.every((el) => el.scrollWidth <= el.clientWidth + 0.5),
        );
        expectPass(
          `phone ${sub}${where}: the page is no wider than the window`,
          document.documentElement.scrollWidth <= innerWidth,
        );
      }
      view.unmount();
      __resetGuestsCache();
      __resetEventsCache();
    }
  });

  it(`at 1280: the rail stays under the top bar`, async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await scrollMid("list");
    const rail = screen.getByRole("navigation", { name: "Wedding modules" });
    const first = rail.querySelector("button, a")!;
    expectPass(
      "rail 1280: its first entry is below the top bar",
      rect(first).top >= rect(topBar()).bottom,
    );
  });
});

describe("one popup for the page, not one per control", () => {
  for (const [width, height] of SIZES) {
    it(`Households at ${width}: no household control mounts a tooltip or menu of its own`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const noTrigger = () =>
        document.querySelector(
          "[data-household-bar] :is([data-closed], [data-open], [aria-haspopup='menu']:not([data-actions-for]))",
        ) === null;
      for (const place of ["top", "end"] as const) {
        if (place === "end") {
          window.scrollTo(0, document.documentElement.scrollHeight);
          await whenStill();
        }
        const bars = document.querySelectorAll("[data-household-bar]");
        const controls = document.querySelectorAll("[data-household-bar] button");
        expectPass(
          `roots ${width} at the ${place}: a screen's worth of households is drawn`,
          bars.length > 2 && bars.length <= 30,
          `${bars.length}`,
        );
        expectPass(
          `roots ${width} at the ${place}: their controls are drawn`,
          controls.length >= bars.length,
        );
        expectPass(
          `roots ${width} at the ${place}: no household control is a menu or tooltip trigger of its own`,
          noTrigger(),
        );
      }
      expectPass(
        `roots ${width}: the last household is drawn at the end`,
        household(299) !== undefined,
      );
      expectPass(`roots ${width}: no menu is open`, document.querySelector("[role=menu]") === null);
    });
  }

  it("at 390: names each icon-only control in the tooltip on keyboard focus", async () => {
    await page.viewport(390, 844);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const add = within(viewBar()).getByRole("button", { name: "Add household" });
    add.focus();
    await vi.waitFor(() => expect(tipPanel()?.textContent).toBe("Add household"));
    expectPass(
      "tip 390: Add household's panel is for the eye only",
      tipPanel()!.getAttribute("aria-hidden") === "true",
    );
    expectPass(
      "tip 390: Add household is not described by it",
      !add.hasAttribute("aria-describedby"),
    );
    const tab = within(viewBar()).getByRole("tab", { name: "RSVPs" });
    tab.focus();
    await vi.waitFor(() => expect(tipPanel()?.textContent).toBe("RSVPs"));
    expectPass(
      "tip 390: the icon-only sub-tab is not described by it",
      !tab.hasAttribute("aria-describedby"),
    );
    const mode = within(viewBar()).getByRole("radio", { name: "Spreadsheet import" });
    const hint = mode.getAttribute("aria-describedby");
    mode.focus();
    await vi.waitFor(() => expect(tipPanel()?.textContent).toBe("Spreadsheet import"));
    expectPass(
      "tip 390: the mode switch is described by its hint alone",
      hint !== null &&
        !hint.includes(" ") &&
        mode.getAttribute("aria-describedby") === hint &&
        document.getElementById(hint)?.textContent?.trim() !== "",
    );
  });

  it("at 1280: shows no tooltip for a sub-tab whose words are on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    within(viewBar()).getByRole("tab", { name: "RSVPs" }).focus();
    await wait(400);
    expectPass("tip 1280: a labelled sub-tab shows none", tipPanel() === null);
  });

  it("at 1280: explains a household's mark on hover", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const opens = (g: Element) =>
      [...g.querySelectorAll<HTMLElement>("[data-household-bar] [data-tip]")].find((el) =>
        el.textContent?.includes("Opened"),
      );
    const opened = opens(await revealWhere((g) => opens(g) !== undefined, "[role=group]"))!;
    opened.scrollIntoView({ block: "center" });
    await frames();
    await userEvent.hover(opened);
    await vi.waitFor(() =>
      expect(tipPanel()?.textContent?.startsWith("A guest opened this invite")).toBe(true),
    );
    expectPass(
      "mark 1280: the panel is painted above the mark",
      rect(tipPanel()!).bottom <= rect(opened).top + 1,
    );
  });

  it("at 1280: reaches a household's mark from the keyboard, ringed inside its edge, its explanation at once", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const opens = (g: Element) =>
      [...g.querySelectorAll<HTMLElement>("[data-household-bar] [data-tip]")].find((el) =>
        el.textContent?.includes("Opened"),
      );
    const mark = opens(await revealWhere((g) => opens(g) !== undefined, "[role=group]"))!;
    const stops = [
      ...document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea"),
    ].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
    stops[stops.indexOf(mark) - 1]!.focus();
    await userEvent.tab();
    expectPass("mark keyboard: Tab reaches the mark", document.activeElement === mark);
    await vi.waitFor(() =>
      expect(tipPanel()?.textContent?.startsWith("A guest opened this invite")).toBe(true),
    );
    expectPass(
      "mark keyboard: the panel shows at once, not after the pointer's delay",
      !tipPanel()!.hasAttribute("data-delayed"),
    );
    const ring = getComputedStyle(mark.firstElementChild!);
    expectPass(
      "mark keyboard: the ring is drawn inside the mark's own edge",
      ring.outlineStyle === "solid" && ring.outlineWidth === "2px" && ring.outlineOffset === "-2px",
      `${ring.outlineStyle} ${ring.outlineWidth} ${ring.outlineOffset}`,
    );
    onTestFinished(() => {
      delete document.documentElement.dataset.theme;
    });
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await frames();
      await screenshotWindow(`mark-keyboard-1280-${theme}`);
    }
    mark.blur();
  });
});

describe("the Guests views' bar icon buttons", () => {
  const look = (button: Element) => {
    const style = getComputedStyle(button);
    return [style.backgroundColor, style.borderTopColor, style.color].map((c) => over(c, "#000"));
  };
  function lifted() {
    const probe = document.createElement("div");
    probe.style.cssText =
      "background-color:color-mix(in oklab, var(--surface) 60%, transparent);border:1px solid var(--gold);color:var(--text)";
    document.body.append(probe);
    const want = look(probe);
    probe.remove();
    return want;
  }

  const CASES = [{ width: 390, sub: "edit", names: ["Add household"] }] as const;
  for (const { width, sub, names } of CASES) {
    it(`at ${width}: lifts ${names.join(" and ")}'s ground under the pointer, in the body ink with a gold edge`, async () => {
      await page.viewport(width, 844);
      render({ module: "guests", sub });
      await loaded(sub);
      for (const name of names) {
        const button = screen.getByRole("button", { name });
        await userEvent.hover(button);
        expectPass(
          `bar ${width}: ${name} lifts under the pointer`,
          JSON.stringify(look(button)) === JSON.stringify(lifted()),
          JSON.stringify(look(button)),
        );
        await userEvent.unhover(button);
      }
    });
  }
});

describe("moving within the stack", () => {
  const searchbox = () => within(viewBar()).getByRole("searchbox");
  const guestRows = () => document.querySelectorAll("tbody > tr[data-row-key]");

  it("brings a long search result back to the foot of the stack, focus kept", async () => {
    await page.viewport(1400, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frames();
    const box = searchbox();
    box.focus({ preventScroll: true });
    await userEvent.fill(box, "Sharma");
    await frames();
    const rows = guestRows();
    expectPass(
      "search deep: more than a screen of rows is left",
      rect(document.querySelector("tbody")!).height > innerHeight,
      `${rangeTotal()} rows`,
    );
    const headFoot = rect(document.querySelector("thead th")!).bottom;
    expectPass(
      "search deep: the first row sits at the stack's foot",
      Math.abs(rect(rows[0]!).top - headFoot) <= 1,
      `${rect(rows[0]!).top} vs ${headFoot}`,
    );
    expectPass("search deep: focus stays in the field", document.activeElement === box);
  });

  it("moves nothing for a search made at the top", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    await userEvent.fill(searchbox(), "Sharma");
    await frames();
    expectPass("search top: the page does not move", window.scrollY === 0);
  });

  it("leaves a short result out from under the stack", async () => {
    await page.viewport(1400, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frames();
    await userEvent.fill(searchbox(), GUESTS_300[200]!.publicId);
    await frames();
    const rows = guestRows();
    expectPass(
      "search short: a few rows are left",
      rows.length > 0 && rangeTotal() < 6,
      `${rangeTotal()} rows`,
    );
    expectPass(
      "search short: the first row is not under the stack",
      rect(rows[0]!).top >= rect(document.querySelector("thead th")!).bottom - 1,
    );
  });

  const TRIGGERS = [
    ["the No reply filter", () => within(viewBar()).getByRole("radio", { name: /^No reply/ })],
    [
      "the Guest head's sort",
      () =>
        within(document.querySelector<HTMLElement>("thead")!).getByRole("button", {
          name: "Guest",
        }),
    ],
    ["the second event", () => within(viewBar()).getAllByRole("tab", { name: /, \d+ guests/ })[1]!],
  ] as const;
  for (const [what, control] of TRIGGERS) {
    it(`brings the list back to the foot for ${what}, focus kept`, async () => {
      await page.viewport(1400, 800);
      render({ module: "guests", sub: "rsvps" });
      await loaded("rsvps");
      window.scrollTo(0, document.documentElement.scrollHeight);
      await frames();
      const target = control();
      await userEvent.click(target);
      await frames();
      const rows = guestRows();
      const headFoot = rect(document.querySelector("thead th")!).bottom;
      const first = rect(rows[0]!).top;
      expectPass(`${what}: the first row is not under the stack`, first >= headFoot - 1);
      const left = rangeTotal();
      expectPass(
        `${what}: the first row sits at the stack's foot`,
        left <= 20 || Math.abs(first - headFoot) <= 1,
        `${first} vs ${headFoot}, ${left} rows`,
      );
      expectPass(`${what}: focus stays on the control pressed`, document.activeElement === target);
    });
  }

  it("brings a household search back to the foot, once the debounce settles", async () => {
    await page.viewport(390, 844);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frames();
    await userEvent.fill(searchbox(), "Sharma");
    await vi.waitFor(() =>
      expect(drawn().length > 0 && drawn().every((g) => nameOf(g).includes("Sharma"))).toBe(true),
    );
    await frames();
    const first = document.querySelector("[data-household-bar]")!;
    expectPass(
      "household search: the first household is not under the stack",
      rect(first).top >= rect(viewBar()).bottom - 1,
    );
    expectPass(
      "household search: focus stays in the field",
      document.activeElement === searchbox(),
    );
  });

  it("puts the new panel at the foot on a sub-tab change made deep, and holds it there", async () => {
    await page.viewport(1280, 800);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    render(
      { module: "guests", sub: "list" },
      {
        ...FULL,
        rsvps: async () => {
          await held;
          return RSVPS_300;
        },
      },
    );
    await loaded("list");
    await scrollMid();
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    await frames();
    const panel = document.getElementById("subpanel-guests")!;
    const foot = () => rect(viewBar()).bottom;
    expectPass(
      "sub-tab deep: the new panel's top is at the foot while it loads",
      Math.abs(rect(panel).top - foot()) <= 1,
      `${rect(panel).top} vs ${foot()}`,
    );
    const before = window.scrollY;
    release();
    await loaded("rsvps");
    expectPass(
      "sub-tab deep: the page does not move again when the data lands",
      window.scrollY === before,
    );
    expectPass(
      "sub-tab deep: the panel's top is still at the foot",
      Math.abs(rect(panel).top - foot()) <= 1,
    );
    expectPass("sub-tab deep: the hold lets go once the data is in", panel.style.minHeight === "");
  });

  it("lets the panel go when the new view's read fails", async () => {
    await page.viewport(1280, 800);
    render(
      { module: "guests", sub: "list" },
      { ...FULL, rsvps: () => new Response("{}", { status: 500 }) },
    );
    await loaded("list");
    await scrollMid("list");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    const panel = document.getElementById("subpanel-guests")!;
    await vi.waitFor(() => expect(within(panel).getByText(/Could not load RSVPs/)).toBeTruthy());
    await frames();
    expectPass("hold failed: the panel is not held a screen tall", panel.style.minHeight === "");
  });

  it("lets the panel go when the host leaves before the data lands", async () => {
    await page.viewport(1280, 800);
    const never = new Promise<never>(() => {});
    render({ module: "guests", sub: "list" }, { ...FULL, rsvps: () => never });
    await loaded("list");
    await scrollMid("list");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    await frames();
    const panel = document.getElementById("subpanel-guests")!;
    expectPass("hold left: held while RSVPs load", panel.style.minHeight !== "");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "Households" }));
    await loaded("list");
    expectPass("hold left: let go with RSVPs gone", panel.style.minHeight === "");
  });

  it("lands the view an invite-message link opens on screen, from deep in a list", async () => {
    await page.viewport(1280, 400);
    render({ module: "guests", sub: "list" }, { ...FULL, customisation: EMPTY_CUSTOMISATION });
    await loaded("list");
    const link = screen.getByRole("link", { name: "Invite, Codes" });
    window.scrollTo(0, scrollY + rect(link).top - rect(viewBar()).bottom - 4);
    await frames();
    expectPass(
      "link deep: the module's heading is under the top bar",
      rect(screen.getByRole("heading", { level: 2, name: "Guests" })).bottom <=
        rect(topBar()).bottom,
    );
    await userEvent.click(link);
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("H2"));
    await vi.waitFor(() => screen.getByText("Save invite"), { timeout: 10_000 });
    await frames();
    const heading = document.activeElement as HTMLElement;
    expectPass("link deep: the page moved rather than clamping to its top", scrollY > 0);
    expectPass(
      "link deep: the heading it lands on is below the top bar",
      rect(heading).top >= rect(topBar()).bottom - 1,
      `${rect(heading).top} vs ${rect(topBar()).bottom}`,
    );
    expectPass("link deep: the new view's bar is painted", onTop(viewBar()));
  });

  for (const [width, height] of SIZES) {
    it(`rings the view a link opens from the keyboard at ${width}`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" }, { ...FULL, customisation: EMPTY_CUSTOMISATION });
      await loaded("list");
      const link = screen.getByRole("link", { name: "Invite, Codes" });
      link.focus();
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("H2"));
      await frames();
      const panel = document.activeElement!.parentElement!;
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(panel);
      expectPass(
        `link ring ${width}: the panel wears the focus ring`,
        outlineStyle === "solid" && outlineWidth === "2px" && outlineOffset === "2px",
        `${outlineStyle} ${outlineWidth} ${outlineOffset}`,
      );
      expectPass(
        `link ring ${width}: the ring's sides are on screen`,
        rect(panel).left >= 4 && rect(panel).right + 4 <= document.documentElement.clientWidth,
        `${rect(panel).left} to ${rect(panel).right}`,
      );
    });
  }

  it("moves nothing on a sub-tab change made at the top", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    await loaded("rsvps");
    expectPass("sub-tab top: the page does not move", window.scrollY === 0);
  });

  it("follows the bar's height into --bar-h, and holds layers with the 0px fallback", async () => {
    await page.viewport(1400, 800);
    const view = render({ module: "guests", sub: "list" });
    await loaded("list");
    const shell = viewBar().closest(".\\@container\\/shell")!;
    const barH = () => cssPx("var(--bar-h)", shell.querySelector("[data-head-strip]")!);
    expectPass("bar-h: one row", Math.abs(barH() - rect(viewBar()).height) <= 0.5);
    view.setSub("rsvps");
    await loaded("rsvps");
    await frames();
    expectPass("bar-h: the bar grows to two rows", rect(viewBar()).height > 80);
    expectPass(
      "bar-h: follows the second row",
      Math.abs(cssPx("var(--bar-h)", document.querySelector("thead")!) - rect(viewBar()).height) <=
        0.5,
    );
    (shell as HTMLElement).style.removeProperty("--bar-h");
    const th = document.querySelector("thead th")!;
    expectPass(
      "bar-h: an unset --bar-h falls back to 0px",
      Math.abs(parseFloat(getComputedStyle(th).top) - rect(topBar()).height) <= 0.5,
    );
  });

  it("writes --bar-h once per settled height, ahead of the bar's slide", async () => {
    await page.viewport(1280, 800);
    const view = render({ module: "guests", sub: "list" });
    await loaded("list");
    const shell = viewBar().closest<HTMLElement>(".\\@container\\/shell")!;
    const barH = () => parseFloat(shell.style.getPropertyValue("--bar-h"));
    const hairline = parseFloat(getComputedStyle(viewBar()).borderBottomWidth);
    const writes: string[] = [];
    const set = shell.style.setProperty.bind(shell.style);
    shell.style.setProperty = (name: string, value: string | null, priority?: string) => {
      if (name === "--bar-h") writes.push(String(value));
      set(name, value, priority);
    };
    const still = document.querySelector<HTMLStyleElement>("style[data-no-transitions]")!;
    still.sheet!.disabled = true;
    const before = rect(viewBar()).height;
    const slid = deferred<void>();
    const slides: { passed: number[]; settled: number; written: number }[] = [];
    const content = viewBar().firstElementChild!.firstElementChild!;
    // WARNING: observers are called in the order they were made, so this one runs after the app's two and before the paint.
    const observer = new ResizeObserver(() => {
      const slide = viewBar()
        .firstElementChild!.getAnimations()
        .filter((a) => a instanceof CSSTransition && a.transitionProperty === "height");
      if (slide.length === 0) return;
      slides.push({
        passed: readHeld(slide, () => rect(viewBar()).height),
        settled: rect(content).height + hairline,
        written: barH(),
      });
      slid.resolve();
    });
    observer.observe(content);
    try {
      view.setSub("rsvps");
      let midSlide = 0;
      let ahead = 0;
      for (let i = 0; i < 30; i += 1) {
        await frames(1);
        const frame = viewBar().firstElementChild as HTMLElement;
        const settled = rect(frame.firstElementChild!).height + hairline;
        if (frame.style.height !== "" && Math.abs(rect(viewBar()).height - settled) > 1) {
          midSlide += 1;
          if (Math.abs(barH() - settled) <= 0.5) ahead += 1;
        }
      }
      await slid.promise;
      const first = slides[0]!;
      const fault = movementFault(before, first.passed, first.settled);
      expectPass("bar-h writes: the slide was seen", fault === null, fault ?? "");
      expectPass(
        "bar-h writes: as a slide starts, --bar-h is already the settled height",
        slides.every((slide) => Math.abs(slide.written - slide.settled) <= 0.5),
        slides.map((slide) => `${slide.written} for ${slide.settled}`).join(", "),
      );
      expectPass(
        "bar-h writes: mid-slide, --bar-h is already the settled height",
        ahead === midSlide,
        `${ahead} of ${midSlide}`,
      );
      await loaded("rsvps");
      await wait(600);
      expectPass(
        "bar-h writes: at most one per settled height",
        writes.length >= 1 && writes.length <= 2,
        writes.join(", "),
      );
      expectPass(
        "bar-h writes: the last is the settled bar",
        Math.abs(barH() - rect(viewBar()).height) <= 0.5,
      );
    } finally {
      observer.disconnect();
      still.sheet!.disabled = false;
    }
  });

  it("keeps the editor's head strip level with its table as it scrolls sideways", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const card = document.querySelectorAll("[data-edit-card]")[3]!;
    const box = card.querySelector("section")!;
    const strip = card.querySelector<HTMLElement>("[data-head-strip]")!;
    expectPass("strip: the table is wider than its box", box.scrollWidth > box.clientWidth);
    box.scrollLeft = 160;
    await vi.waitFor(() => expect(strip.scrollLeft).toBe(box.scrollLeft));
    expectPass("strip: follows the box", strip.scrollLeft === box.scrollLeft);
    const heads = [...strip.querySelectorAll("th")];
    const cells = [...box.querySelectorAll("tbody:first-of-type > tr:first-child > td")];
    expectPass(
      "strip: every head is over its column",
      heads.length === cells.length &&
        heads.every((h, i) => Math.abs(rect(h).left - rect(cells[i]!).left) <= 1),
    );
    const other = document.querySelectorAll<HTMLElement>("[data-edit-card] [data-head-strip]")[0]!;
    expectPass("strip: another card's strip stays put", other.scrollLeft === 0);
  });

  it("shows a cut-short event name whole, from a button", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await vi.waitFor(() =>
      expect(
        document.querySelector(
          "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
        ),
      ).not.toBeNull(),
    );
    const card = document.querySelector("[data-edit-card]")!;
    const button = card.querySelector<HTMLButtonElement>(
      "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
    )!;
    button.focus();
    await userEvent.keyboard("{Enter}");
    const panel = await screen.findByRole("dialog", {
      name: "Event: Sangeet night and welcome dinner",
    });
    expectPass(
      "event name: the whole name opens",
      panel.textContent?.includes("Sangeet night and welcome dinner") === true,
    );
    await vi.waitFor(() => expect(document.activeElement).toBe(panel));
    expectPass(
      "event name: the head says it is open",
      button.getAttribute("aria-expanded") === "true",
    );
    expectPass(
      "event name: a name that fits is plain",
      card.querySelector("[data-head-strip] button[aria-label='Event: Mehndi']") === null,
    );
    expectPass(
      "event name: no head mounts a popover of its own",
      document.querySelectorAll('[data-slot="popover-content"]').length === 1 &&
        panel.matches('[data-slot="popover-content"]') &&
        panel.closest("[data-edit-card]") === null &&
        card.querySelector("[data-head-strip] [data-slot]") === null,
    );
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass(
      "event name: Escape gives focus back to the head",
      document.activeElement === button,
    );
    expectPass(
      "event name: the head says it is closed",
      button.getAttribute("aria-expanded") === "false",
    );
    await userEvent.click(button);
    const reopened = await screen.findByRole("dialog");
    await vi.waitFor(() => expect(document.activeElement).toBe(reopened));
    await userEvent.click(button);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass(
      "event name: a press on the open head closes it, and it stays closed",
      screen.queryByRole("dialog") === null && button.getAttribute("aria-expanded") === "false",
    );
    await userEvent.click(button);
    await screen.findByRole("dialog");
    await userEvent.click(card.querySelector("input")!);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass(
      "event name: a press elsewhere closes it",
      button.getAttribute("aria-expanded") === "false",
    );
    expectPass(
      "event name: a press on a field keeps the focus there",
      document.activeElement === card.querySelector("input"),
    );
    const brunch = [
      ...card.querySelectorAll<HTMLElement>("[data-head-strip] [data-event-head]"),
    ].find((head) => head.textContent === "Farewell brunch")!;
    const wide = document.createElement("style");
    wide.textContent = `[data-event-head="${brunch.dataset.eventHead}"] { letter-spacing: 1em !important; }`;
    document.head.append(wide);
    onTestFinished(() => wide.remove());
    await page.viewport(1279, 800);
    const brunchHead = "[data-head-strip] button[aria-label='Event: Farewell brunch']";
    await vi.waitFor(() => expect(card.querySelector(brunchHead)).not.toBeNull());
    const other = document
      .querySelectorAll("[data-edit-card]")[1]!
      .querySelector<HTMLButtonElement>(
        "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
      )!;
    other.focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog");
    expectPass(
      "event name: one popover at a time",
      document.querySelectorAll("[role=dialog]").length === 1,
    );
    wide.textContent = `[data-event-head="${brunch.dataset.eventHead}"] { font-size: 2px !important; }`;
    await page.viewport(1280, 800);
    await vi.waitFor(() => expect(card.querySelector(brunchHead)).toBeNull());
    await new Promise((settle) => requestAnimationFrame(settle));
    expectPass(
      "event name: a head that leaves closes only its own popover",
      other.isConnected && other.getAttribute("aria-expanded") === "true",
    );
    const fits = document.createElement("style");
    fits.textContent = "[data-event-head] { font-size: 2px !important; }";
    document.head.append(fits);
    onTestFinished(() => fits.remove());
    await page.viewport(1279, 800);
    await vi.waitFor(() => expect(other.isConnected).toBe(false));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass("event name: no popover outlives its head", screen.queryByRole("dialog") === null);
  });
});

describe("the households' heads, as Chrome exposes them", () => {
  it("names four column heads in every household table, and none in the strip", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const tables = document.querySelectorAll("[role=group] table").length;
    const nodes = await accessibilityTree();
    const heads = nodes.filter((n) => !n.ignored && n.role?.value === "columnheader");
    const names = new Set(heads.map((n) => n.name?.value));
    expectPass(
      "ax: one head per column per household",
      heads.length === tables * 4,
      `${heads.length}`,
    );
    expectPass(
      "ax: the heads are named",
      names.size === 4 && ["Guest", "Events", "Plus-one", "Code"].every((n) => names.has(n)),
    );
  });
});

describe("each view goes narrow at its own line", () => {
  it("draws the households' tables down to 47rem, and every action stays reachable", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const firstBar = () => document.querySelector("[data-household-bar]")!;
    await panelTo(47 * 16 + 1);
    expectPass(
      "narrow households: wide just above the line",
      document.querySelector("[data-head-strip]") !== null,
    );
    const actions = [...firstBar().querySelectorAll("button")];
    expectPass("narrow households: the bar has its icons", actions.length >= 3);
    expectPass("narrow households: every action is reachable", actions.every(reachable));
    await userEvent.click(
      within(firstBar() as HTMLElement).getByRole("button", { name: "Deactivate" }),
    );
    const confirm = within(firstBar() as HTMLElement).getByRole("button", { name: "Confirm" });
    const cancel = within(firstBar() as HTMLElement).getByRole("button", { name: "Cancel" });
    expectPass(
      "narrow households: the confirmation is reachable",
      reachable(confirm) && reachable(cancel),
    );
    expectPass(
      "narrow households: the bar keeps its height while it asks",
      Math.abs(rect(firstBar()).height - cssPx("var(--hh-bar-h)")) <= 0.5,
    );
    await userEvent.click(cancel);
    await panelTo(47 * 16 - 1);
    expectPass(
      "narrow households: narrow just below the line",
      document.querySelector("[data-head-strip]") === null,
    );
    const menu = within(firstBar() as HTMLElement).getByRole("button", { name: /^Actions for / });
    expectPass("narrow households: the menu is reachable", reachable(menu));
    await panelTo(47 * 16 + 1);
    expectPass(
      "narrow households: stays narrow a pixel above",
      document.querySelector("[data-head-strip]") === null,
    );
    await panelTo(48 * 16 + 1);
    expectPass(
      "narrow households: wide again a rem above",
      document.querySelector("[data-head-strip]") !== null,
    );
  });

  it("draws the RSVP table down to 64.5rem for an editor, every button on screen", async () => {
    await page.viewport(1400, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    await panelTo(64.5 * 16 + 1);
    expectPass("narrow rsvps: wide just above the line", document.querySelector("table") !== null);
    const buttons = [...document.querySelectorAll<HTMLElement>("tbody button")].filter(
      (b) => rect(b).bottom > rect(viewBar()).bottom && rect(b).bottom < innerHeight,
    );
    expectPass(
      "narrow rsvps: every reply button on screen is reachable",
      buttons.length > 0 && buttons.every(reachable),
    );
    await panelTo(64.5 * 16 - 1);
    expectPass(
      "narrow rsvps: stacked just below the line",
      document.querySelector("table") === null,
    );
  });
});

describe("the invite builder's two tiers in the view bar", () => {
  const SAME_ROW_WINDOW = 1296;
  const views = () => screen.getByRole("tablist", { name: "Views", hidden: true });
  const sections = () => screen.getByRole("tablist", { name: "Invite sections" });

  async function openInvite(width: number, sub: string, height = 800) {
    await page.viewport(width, height);
    render({ module: "invite", sub }, { customisation: EMPTY_CUSTOMISATION });
    await vi.waitFor(() => screen.getByText("Save invite"), { timeout: 10_000 });
    await frames();
  }

  async function shoot(name: string) {
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await frames();
      await screenshotWindow(`${name}-${theme}`);
    }
    delete document.documentElement.dataset.theme;
  }

  it("draws the sections only under Content", async () => {
    await openInvite(1280, "template");
    expectPass(
      "tiers: no section strip on Template",
      screen.queryByRole("tablist", { name: "Invite sections" }) === null,
    );
    await userEvent.click(within(views()).getByRole("tab", { name: "Content" }));
    await vi.waitFor(() => sections());
    expectPass("tiers: the section strip is in the view bar", viewBar().contains(sections()));
  });

  it("fades the sections in and out on the views' row, as Content is chosen and left", async () => {
    await openInvite(SAME_ROW_WINDOW, "template");
    const still = document.querySelector("style[data-no-transitions]")!;
    still.remove();
    document.documentElement.style.setProperty("--motion-scale", "10");
    try {
      const track = () => document.querySelector<HTMLElement>("[data-section-track]")!;
      const moving = () =>
        track()
          .getAnimations()
          .map((a) => (a as CSSTransition).transitionProperty)
          .toSorted()
          .join(",");
      const settle = async () => {
        await vi.waitFor(() => expect(track().getAnimations()).toHaveLength(0), {
          timeout: 10_000,
        });
        await frames();
      };
      expectPass(
        "tiers motion: kept off Content, drawing nothing",
        track() !== null && track().hidden && rect(track()).width === 0,
      );
      await userEvent.click(within(views()).getByRole("tab", { name: "Content" }));
      await frames(1);
      expectPass(
        "tiers motion: the sections fade and slide in",
        moving().includes("opacity") && moving().includes("translate"),
        moving(),
      );
      expectPass(
        "tiers motion: from below full opacity",
        parseFloat(getComputedStyle(track()).opacity) < 1,
      );
      await settle();
      expectPass(
        "tiers motion: in, and at rest",
        getComputedStyle(track()).opacity === "1" &&
          getComputedStyle(track()).translate === "none" &&
          onTop(sections()),
      );
      await userEvent.click(within(views()).getByRole("tab", { name: "Style" }));
      await frames(1);
      expectPass(
        "tiers motion: still drawn while they fade out",
        rect(track()).width > 0 && moving().includes("opacity"),
        moving(),
      );
      await settle();
      expectPass(
        "tiers motion: gone once faded",
        rect(track()).width === 0 &&
          screen.queryByRole("tablist", { name: "Invite sections" }) === null,
      );
    } finally {
      document.documentElement.style.removeProperty("--motion-scale");
      document.head.append(still);
    }
  });

  it("puts the sections on the views' row on a wide window, held under the top bar as the page scrolls", async () => {
    await openInvite(SAME_ROW_WINDOW, "content", 400);
    expectPass(
      "tiers wide: one row",
      Math.abs(rect(sections()).top - rect(views()).top) <= 1,
      `${rect(sections()).top} vs ${rect(views()).top}`,
    );
    for (const strip of [views(), sections()]) {
      expectPass("tiers wide: each strip is 28px", Math.abs(rect(strip).height - 28) <= 0.5);
    }
    window.scrollTo(0, 2000);
    await frames();
    expectPass(
      "tiers wide: the bar holds under the top bar",
      Math.abs(rect(viewBar()).top - rect(topBar()).bottom) <= 1,
    );
    expectPass("tiers wide: the sections are painted", onTop(sections()));
    await shoot("invite-tiers-wide");
  });

  it("gives the sections a row of their own on a narrower panel", async () => {
    await openInvite(1024, "content");
    expectPass(
      "tiers 1024: the sections sit below the views",
      rect(sections()).top >= rect(views()).bottom - 0.5,
    );
    expectPass("tiers 1024: the sections are in the bar", viewBar().contains(sections()));
  });

  it("draws one pill and its menu on a phone, in place of both strips", async () => {
    await openInvite(390, "content");
    expectPass("tiers 390: the views strip is hidden", rect(views()).width === 0);
    expectPass(
      "tiers 390: no section strip",
      screen.queryByRole("tablist", { name: "Invite sections" }) === null,
    );
    const place = screen.getByRole("button", { name: /Choose a view or section/ });
    expectPass("tiers 390: the pill is in the bar", viewBar().contains(place));
    expectPass("tiers 390: the pill is 28px", Math.abs(rect(place).height - 28) <= 0.5);
    const [word, chevron] = [...place.children] as HTMLElement[];
    const reads = (el: HTMLElement) => {
      const ground = backdrop(el);
      return contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
    };
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await frames();
      expectPass(
        `tiers 390: the pill's word reads on its glass, ${theme}`,
        reads(word!) >= WCAG_TEXT_MIN,
        `${reads(word!)}`,
      );
      expectPass(
        `tiers 390: the chevron reads on its glass, ${theme}`,
        reads(chevron!) >= WCAG_TEXT_MIN,
        `${reads(chevron!)}`,
      );
      await userEvent.hover(place);
      await frames();
      expectPass(
        `tiers 390: the hovered chevron reads on its glass, ${theme}`,
        reads(chevron!) >= WCAG_TEXT_MIN,
        `${reads(chevron!)}`,
      );
      await userEvent.unhover(place);
    }
    delete document.documentElement.dataset.theme;
    await shoot("invite-phone-390");

    await userEvent.click(place);
    const welcome = await vi.waitFor(() => screen.getByRole("menuitemradio", { name: "Welcome" }));
    await shoot("invite-phone-menu-390");
    await userEvent.click(welcome);
    await vi.waitFor(() =>
      expectPass(
        "tiers 390: the chosen section shows",
        document.getElementById("invite-welcome")?.hidden === false,
      ),
    );
    expectPass(
      "tiers 390: the pill names it",
      place.isConnected &&
        place.getAttribute("aria-label") === "Invite: Welcome. Choose a view or section",
    );
  });

  it("keeps the module's strip on a phone while the invite loads, and when its read fails", async () => {
    await page.viewport(390, 844);
    let finish: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => (finish = resolve));
    render({ module: "invite", sub: "content" }, { customisation: () => pending });
    await frames();
    const place = () => screen.queryByRole("button", { name: /Choose a view or section/ });
    expectPass("tiers loading: the views strip shows", rect(views()).width > 0);
    expectPass("tiers loading: no pill yet", place() === null);
    finish(new Response("{}", { status: 500 }));
    await wait(300);
    await frames();
    expectPass("tiers failed: the views strip still shows", rect(views()).width > 0);
    expectPass("tiers failed: no pill", place() === null);
    expectPass(
      "tiers failed: the builder says so",
      screen.queryByRole("alert")?.textContent?.includes("Could not load the invite") === true,
    );
  });

  it("leaves no --bar-h behind on a move to a module with no bar", async () => {
    await page.viewport(1280, 400);
    const view = render(
      { module: "guests", sub: "list", canManage: false },
      { ...FULL, customisation: EMPTY_CUSTOMISATION },
    );
    await loaded("list");
    const shell = viewBar().closest<HTMLElement>(".\\@container\\/shell")!;
    expectPass(
      "bar-h gone: set while Guests has its bar",
      shell.style.getPropertyValue("--bar-h") !== "",
    );
    view.setModule("checklist");
    view.setSub("index");
    await frames();
    expectPass(
      "bar-h gone: Checklist draws no bar",
      document.querySelector("[data-view-bar]") === null,
    );
    expectPass(
      "bar-h gone: the property is removed",
      shell.style.getPropertyValue("--bar-h") === "",
    );
  });
});

describe.runIf(import.meta.env.VITE_GUESTS_STACK_BENCH === "1")("the stuck layers' cost", () => {
  it("records layout and style time over a scroll, stuck and unstuck", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const session = cdp();
    await session.send("Performance.enable");
    const metric = async () => {
      const { metrics } = (await session.send("Performance.getMetrics")) as {
        metrics: { name: string; value: number }[];
      };
      const get = (n: string) => metrics.find((m) => m.name === n)?.value ?? 0;
      return {
        layout: get("LayoutDuration") + get("RecalcStyleDuration"),
        script: get("ScriptDuration"),
      };
    };
    const run = async () => {
      window.scrollTo(0, 0);
      await frames();
      const start = await metric();
      const end = document.documentElement.scrollHeight - innerHeight;
      for (let y = 0; y <= end; y += 400) {
        window.scrollTo(0, y);
        await frames(1);
      }
      const done = await metric();
      return { layout: done.layout - start.layout, script: done.script - start.script };
    };
    await run();
    const stuck: number[] = [];
    const unstuck: number[] = [];
    const scripted: number[] = [];
    const style = document.createElement("style");
    style.dataset.unstick = "";
    style.textContent =
      "[data-view-bar], [data-head-strip], [data-household-bar] { position: static !important; }";
    for (let round = 0; round < 3; round += 1) {
      const held = await run();
      stuck.push(held.layout);
      scripted.push(held.script);
      document.head.append(style);
      unstuck.push((await run()).layout);
      style.remove();
    }
    const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[1]!;
    const cost = {
      stuckMs: Math.round(median(stuck) * 1000 * 10) / 10,
      unstuckMs: Math.round(median(unstuck) * 1000 * 10) / 10,
      ratio: Math.round((median(stuck) / median(unstuck)) * 100) / 100,
      scriptMs: Math.round(median(scripted) * 1000 * 10) / 10,
      steps: Math.ceil((document.documentElement.scrollHeight - innerHeight) / 400),
    };
    // oxlint-disable-next-line no-console -- the measurement is this test's output.
    console.log(`STICKY-COST ${JSON.stringify(cost)}`);
    await commands.writeFile(
      ".vitest/guests-stack/sticky-cost.json",
      `${JSON.stringify(cost, null, 2)}\n`,
    );
    expect(cost.steps).toBeGreaterThan(100);
  }, 180_000);
});

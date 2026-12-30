import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { WordmarkPlaceholder } from "@cire/ui/wordmark";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => ({ markSeq: 0, rows: [] }),
  markRsvpChangesSeen: async () => {},
}));

import ModuleShell from "../../src/components/ModuleShell";
import ModuleSidebar, { BESIDE_RAIL } from "../../src/components/ModuleSidebar";
import { PAGE_MAIN } from "../../src/components/shell-layout";
import type { Module } from "../../src/lib/dashboard-route";
import type { RailCounts } from "../../src/lib/rail-counts";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import type { Tier } from "../../src/lib/tiers";
import { rangeTotal } from "../test-support/reveal";
import { eventPayload, guestList } from "../test-support/rsvp-guests";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

const EXPANDED = 224;
const COLLAPSED = 42;

const shot = (name: string) =>
  `__screenshots__/ModuleSidebar.collapse.browser.test.tsx/${name}.png`;

function renderPage(guests = 12, tier: Tier = "gold") {
  const payload = { events: [eventPayload("evt_ceremony", "Ceremony", guestList(guests), 0)] };
  authFetch.mockImplementation(
    async (input: unknown) =>
      new Response(JSON.stringify(String(input).endsWith("/budget") ? NO_BUDGET : payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
  const rows = payload.events[0]!.guests.length + payload.events[0]!.unresponded.length;
  render(() => (
    <div class="@container/frame">
      <div class="chrome-scope contents">
        <header
          data-top-bar
          class="border-border bg-bg/95 sticky top-0 z-30 border-b backdrop-blur-md"
        >
          <div class="page-frame flex h-[calc(var(--top-bar-h)-1px)] items-center gap-2">
            <WordmarkPlaceholder />
          </div>
        </header>
        <main class={PAGE_MAIN}>
          <ModuleShell
            weddingId="wed_1"
            weddingName="Rosa & Viktor"
            weddingSlug="rosa-and-viktor"
            callerRole="owner"
            canManage
            canEdit
            module="guests"
            sub="rsvps"
            onModule={() => {}}
            onSub={() => {}}
            pageEvent={undefined}
            onPageEvent={() => {}}
            tier={tier}
            entitlements={[]}
            guestCap={1000}
          />
        </main>
      </div>
    </div>
  ));
  return rows;
}

const drawn = () =>
  document.querySelectorAll(
    'tbody > tr[data-row-key], ul[aria-label^="Replies"] > li[data-row-key]',
  );

async function ready(rows: number) {
  await vi.waitFor(
    () => {
      expect(rangeTotal()).toBe(rows);
      expect(drawn().length).toBeGreaterThan(2);
      expect(document.querySelector("[aria-busy=true]")).toBeNull();
    },
    { timeout: 5_000 },
  );
  await document.fonts.ready;
}

const rail = () => document.querySelector<HTMLElement>("[data-rail]")!;
const nav = () => screen.getByRole("navigation", { name: "Wedding modules" });
const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
const row = (name: string | RegExp) => within(nav()).getByRole("button", { name });
const seating = () => row(/^Seating — locked/);
const IN_MARGIN = { position: { x: 8, y: 8 } };
const main = () => document.querySelector("main")!;
const restPointer = () => userEvent.hover(main(), IN_MARGIN);
const upgrade = () => screen.queryByRole("button", { name: "Upgrade to Gold" });
const tip = () => document.querySelector<HTMLElement>("[data-rail-tip]");
const width = (el: Element) => el.getBoundingClientRect().width;
const box = (el: Element) => el.getBoundingClientRect();
const glyph = (el: Element) => el.querySelector("svg")!;
const labelOf = (el: Element) => el.querySelector("[data-rail-label]")!;
const marks = () =>
  [...rail().querySelectorAll("svg")].map((svg) => {
    const { left, top } = svg.getBoundingClientRect();
    return [left, top];
  });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function restOffTiles(sheet: HTMLElement) {
  await userEvent.hover(within(sheet).getByRole("heading", { level: 3, name: "Planning" }));
  expect(sheet.querySelector("li button:hover")).toBeNull();
}

async function slide(to: number) {
  await userEvent.click(toggle());
  await expect.poll(() => width(rail())).toBe(to);
}

async function openTip(): Promise<HTMLElement> {
  const found = await vi.waitFor(
    () => {
      const el = tip();
      if (!el) throw new Error("no rail label open");
      return el;
    },
    { timeout: 3000 },
  );
  await Promise.all(found.getAnimations().map((animation) => animation.finished));
  return found;
}

function composite(layers: readonly string[], alpha = 1): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  layers.forEach((layer, i) => {
    ctx.globalAlpha = i === layers.length - 1 ? alpha : 1;
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  });
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function backgrounds(el: Element): string[] {
  const layers: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") layers.push(bg);
  }
  return layers.toReversed();
}

function ratio(el: Element, under: readonly string[] = []): number {
  const backdrop = composite([...backgrounds(el), ...under]);
  const style = getComputedStyle(el);
  const ink = composite([backdrop, style.color], Number(style.opacity));
  return contrastRatio(ink, backdrop)!;
}

function expectOnTop(el: Element, what: string) {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const found = hit ? `<${hit.tagName.toLowerCase()}> "${hit.textContent?.trim()}"` : "nothing";
  expect(hit !== null && el.contains(hit), `${what} is covered by ${found}`).toBe(true);
}

interface AXNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  description?: { value: string };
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

const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();

async function describedAs(name: string): Promise<string> {
  return vi.waitFor(async () => {
    const buttons = (await accessibilityTree()).filter(
      (node) => !node.ignored && node.role?.value === "button" && same(node.name?.value, name),
    );
    expect(buttons, `buttons named ${JSON.stringify(name)}`).toHaveLength(1);
    return buttons[0]!.description?.value ?? "";
  });
}

async function readOut(text: string): Promise<number> {
  return (await accessibilityTree()).filter(
    (node) => !node.ignored && node.role?.value === "StaticText" && same(node.name?.value, text),
  ).length;
}

beforeAll(async () => {
  await import("../../src/components/MenuSheet");
});

beforeEach(() => {
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
});

afterEach(async () => {
  for (const d of document.querySelectorAll("dialog[open]")) (d as HTMLDialogElement).close();
  cleanup();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
  window.scrollTo(0, 0);
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("the right of a row: counts and plans", () => {
  const COUNTS = {
    guests: { shown: "84/120", spoken: "84 of 120 replied" },
    checklist: { shown: "6 due", spoken: "6 tasks due within 14 days" },
  };

  function mountRail(tier: Tier = "gold") {
    const [counts, setCounts] = createSignal<RailCounts>(COUNTS);
    render(() => (
      <div class="@container/shell" style={{ width: "1200px" }}>
        <div class={BESIDE_RAIL}>
          <ModuleSidebar
            weddingId="wed_1"
            weddingSlug="rosa-and-viktor"
            canManage={false}
            active="overview"
            tier={tier}
            counts={counts()}
            onSelect={() => {}}
          />
        </div>
      </div>
    ));
    return (next: RailCounts) => {
      setCounts(next);
      flush();
    };
  }

  const countOf = (el: Element) => el.querySelector<HTMLElement>("[data-rail-count]");
  const pillOf = (el: Element) => el.querySelector<HTMLElement>("[data-rail-plan-pill]");
  const dotOf = (el: Element) => el.querySelector<HTMLElement>("[data-rail-dot]");

  for (const theme of ["light", "dark"] as const) {
    it(`sets the count and the plan at the row's right, every row one height, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      mountRail("ivory");
      await document.fonts.ready;
      const guests = row(/^Guests/);
      const checklist = row(/^Checklist/);
      const overview = row("Overview");
      expect(box(guests).right - box(countOf(guests)!).right).toBeCloseTo(12, 0);
      expect(countOf(checklist)).toBeNull();
      expect(pillOf(checklist)?.textContent).toBe("Gold");
      expect(box(checklist).right - box(pillOf(checklist)!).right).toBeCloseTo(12, 0);
      expect(pillOf(seating())?.textContent).toBe("Gold");
      expect(getComputedStyle(pillOf(checklist)!).textTransform).toBe("uppercase");
      for (const el of [guests, checklist, seating()]) {
        expect(box(el).height).toBe(box(overview).height);
      }
      expect(box(labelOf(guests)).right).toBeLessThanOrEqual(box(countOf(guests)!).left);
      await page.screenshot({ path: shot(`${theme}-1280-counts-ivory`) });
    });

    it(`puts a dot on a counted icon when collapsed, and the count in its tooltip, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      mountRail("gold");
      const before = marks();
      await slide(COLLAPSED);
      expect(marks()).toEqual(before.map(([, top]) => [box(glyph(row("Overview"))).left, top]));
      const guests = row(/^Guests/);
      expect(countOf(guests)).toBeNull();
      expect(pillOf(row(/^Seating/))).toBeNull();
      const dot = dotOf(guests)!;
      const icon = box(glyph(guests));
      expect(box(dot).width).toBe(6);
      expect(box(dot).right).toBeCloseTo(icon.right + 2, 0);
      expect(box(dot).top).toBeCloseTo(icon.top - 2, 0);
      expect(dotOf(row("Overview"))).toBeNull();
      await userEvent.hover(guests);
      const label = await openTip();
      expect([...label.querySelectorAll("span")].map((el) => el.textContent).at(-1)).toBe(
        "84 of 120 replied",
      );
      await page.screenshot({ path: shot(`${theme}-1280-counts-collapsed`) });
    });
  }

  it("keeps the space in a count while its characters change", async () => {
    await page.viewport(1280, 800);
    const setCounts = mountRail("crimson");
    await document.fonts.ready;
    const due = (shown: string) => ({
      ...COUNTS,
      checklist: { shown, spoken: `${shown} within 14 days` },
    });
    setCounts(due("99 due"));
    const count = countOf(row(/^Checklist/))!;
    const settled = async () => {
      await Promise.all(count.getAnimations({ subtree: true }).map((a) => a.finished));
      await expect.poll(() => count.querySelector(".rail-count-new")).toBeNull();
      return width(count);
    };
    const atRest = await settled();
    setCounts(due("100 due"));
    expect(count.querySelectorAll(".rail-count-new")).toHaveLength(7);
    const changing = width(count);
    expect(changing).toBeCloseTo(await settled(), 1);
    expect(changing).toBeGreaterThan(atRest);
  });

  it("fits every name beside its plan or its largest count on the narrow rail, on the label's baseline", async () => {
    localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
    await page.viewport(1000, 800);
    const worst = {
      guests: { shown: "4999/5000", spoken: "4999 of 5000 replied" },
      checklist: { shown: "999 due", spoken: "999 tasks due within 14 days" },
      vendors: { shown: "99 to book", spoken: "99 services to book" },
    };
    const baseline = (el: Element) => {
      const probe = document.createElement("span");
      probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      el.append(probe);
      const y = probe.getBoundingClientRect().top;
      probe.remove();
      return y;
    };
    for (const tier of ["ivory", "crimson"] as const) {
      const { unmount } = render(() => (
        <div class="@container/shell" style={{ width: "900px" }}>
          <div class={BESIDE_RAIL}>
            <ModuleSidebar
              weddingId="wed_1"
              weddingSlug="rosa-and-viktor"
              canManage={false}
              active="overview"
              tier={tier}
              counts={worst}
              onSelect={() => {}}
            />
          </div>
        </div>
      ));
      await document.fonts.ready;
      expect(width(rail())).toBe(208);
      const marked = [...nav().querySelectorAll<HTMLElement>("button")].filter((el) =>
        el.querySelector("[data-rail-count], [data-rail-plan-pill]"),
      );
      expect(marked.length).toBeGreaterThan(2);
      for (const el of marked) {
        const label = labelOf(el) as HTMLElement;
        const right = el.querySelector("[data-rail-count], [data-rail-plan-pill]")!;
        expect(label.scrollWidth, `${tier} ${label.textContent} truncated`).toBeLessThanOrEqual(
          label.clientWidth,
        );
        expect(box(right).left - box(label).right).toBeGreaterThanOrEqual(8);
      }
      const offsets = marked
        .map((el) => [el.querySelector("[data-rail-count]"), labelOf(el)] as const)
        .filter(([count]) => count !== null)
        .map(([count, label]) => Math.abs(baseline(count!) - baseline(label)));
      expect(offsets.length).toBeGreaterThan(0);
      expect(Math.max(...offsets)).toBeLessThanOrEqual(1);
      if (tier === "crimson") await page.screenshot({ path: shot("light-900-counts-worst") });
      unmount();
    }
  });

  it("cross-fades only the characters that changed, and draws no old one under reduced motion", async () => {
    await page.viewport(1280, 800);
    const setCounts = mountRail("gold");
    const guests = row(/^Guests/);
    expect(guests.querySelector(".rail-count-new")).toBeNull();
    setCounts({ ...COUNTS, guests: { shown: "85/120", spoken: "85 of 120 replied" } });
    const changed = [...guests.querySelectorAll(".rail-count-new")].map((el) => el.textContent);
    expect(changed).toEqual(["5"]);
    expect([...guests.querySelectorAll(".rail-count-old")].map((el) => el.textContent)).toEqual([
      "4",
    ]);
    const motion = guests.querySelector(".rail-count-new")!.getAnimations() as CSSAnimation[];
    expect(motion.map((animation) => animation.animationName)).toEqual(["rail-count-in"]);
    expect(getComputedStyle(countOf(guests)!).getPropertyValue("--count-dir")).toBe("1");
    expect(guests.getAttribute("aria-label")).toBe("Guests, 85 of 120 replied");
    await Promise.all(motion.map((animation) => animation.finished));
    await expect.poll(() => countOf(guests)!.querySelector(".rail-count-old")).toBeNull();
    expect(countOf(guests)!.textContent).toBe("85/120");

    await commands.emulateMedia({ reducedMotion: "reduce" });
    setCounts({ ...COUNTS, guests: { shown: "84/120", spoken: "84 of 120 replied" } });
    expect(getComputedStyle(countOf(guests)!).getPropertyValue("--count-dir")).toBe("-1");
    expect(getComputedStyle(guests.querySelector(".rail-count-old")!).display).toBe("none");
  });

  it("draws no old character for a change that lands while the last one is still moving", async () => {
    await page.viewport(1280, 800);
    const setCounts = mountRail("gold");
    const guests = row(/^Guests/);
    setCounts({ ...COUNTS, guests: { shown: "85/120", spoken: "85 of 120 replied" } });
    expect(guests.querySelectorAll(".rail-count-old")).toHaveLength(1);
    setCounts({ ...COUNTS, guests: { shown: "86/120", spoken: "86 of 120 replied" } });
    expect(guests.querySelectorAll(".rail-count-old")).toHaveLength(0);
    expect([...guests.querySelectorAll(".rail-count-new")].map((el) => el.textContent)).toEqual([
      "6",
    ]);
  });

  it("fades a count in when it arrives after the rail has drawn", async () => {
    await page.viewport(1280, 800);
    const setCounts = mountRail("gold");
    setCounts({ checklist: COUNTS.checklist });
    expect(countOf(row(/^Guests/))).toBeNull();
    await nextFrame();
    setCounts(COUNTS);
    const arrived = [...countOf(row(/^Guests/))!.querySelectorAll(".rail-count-new")];
    expect(arrived.map((el) => el.textContent).join("")).toBe("84/120");
    expect(countOf(row(/^Guests/))!.querySelector(".rail-count-old")).toBeNull();
  });

  it("fades a count in when it arrives after a change of width has collapsed and opened the rail", async () => {
    await page.viewport(1280, 800);
    const setCounts = mountRail("gold");
    setCounts({ checklist: COUNTS.checklist });
    const shell = rail().closest<HTMLElement>('[class*="@container/shell"]')!;
    shell.style.width = "1000px";
    await expect.poll(() => width(rail())).toBe(COLLAPSED);
    shell.style.width = "1200px";
    await expect.poll(() => width(rail())).toBe(EXPANDED);
    await nextFrame();
    setCounts(COUNTS);
    const arrived = [...countOf(row(/^Guests/))!.querySelectorAll(".rail-count-new")];
    expect(arrived.map((el) => el.textContent).join("")).toBe("84/120");
  });
});

describe("the collapsed rail at desktop width", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`shows a row's label beside it, on top, readable, in the ${theme} theme`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      await ready(renderPage(12, "ivory"));
      expect(width(rail())).toBe(EXPANDED);
      expect(tip()).toBeNull();
      const overviewRow = row("Overview");
      expect(box(labelOf(overviewRow)).left - box(glyph(overviewRow)).right).toBeCloseTo(12, 1);
      expect(box(glyph(toggle())).left).toBe(box(glyph(overviewRow)).left);
      expect(box(toggle()).bottom).toBeLessThan(box(overviewRow).top);
      await userEvent.hover(overviewRow);
      await vi.waitFor(() => expect(tip()?.textContent).toBe("Your wedding at a glance"));
      await userEvent.hover(toggle());
      await vi.waitFor(() => expect(tip()?.textContent).toBe("Collapse sidebar"));
      await restPointer();
      await vi.waitFor(() => expect(tip()).toBeNull());
      await page.screenshot({ path: shot(`${theme}-1280-expanded`) });
      const before = marks();

      await slide(COLLAPSED);
      expect(width(nav())).toBe(COLLAPSED);
      expect(marks()).toEqual(before);
      for (const each of within(nav()).getAllByRole("button")) {
        expect(each.scrollWidth, `${each.textContent} spills past the rail`).toBeLessThanOrEqual(
          each.clientWidth,
        );
      }
      const pill = getComputedStyle(nav().querySelector("span[aria-hidden='true']")!);
      for (const each of within(nav()).getAllByRole("button")) {
        const active = each.getAttribute("aria-current") === "page";
        const measured = ratio(glyph(each), active ? [pill.backgroundColor] : []);
        expect(
          measured,
          `${each.getAttribute("aria-label") ?? each.textContent} icon measured ${measured.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      }
      expect(getComputedStyle(glyph(row(/^Guests/))).color).not.toBe(
        getComputedStyle(glyph(row("Overview"))).color,
      );
      await restPointer();
      await vi.waitFor(() => expect(tip()).toBeNull());
      await page.screenshot({ path: shot(`${theme}-1280-collapsed`) });

      const overview = row("Overview");
      await userEvent.hover(overview);
      const label = await openTip();
      expect(label.textContent).toBe("OverviewYour wedding at a glance");
      const at = label.getBoundingClientRect();
      const from = overview.getBoundingClientRect();
      expect(at.left - rail().getBoundingClientRect().right).toBeCloseTo(8, 0);
      expect(Math.abs(at.top + at.height / 2 - (from.top + from.height / 2))).toBeLessThanOrEqual(
        1,
      );
      expectOnTop(label, "the Overview label");
      for (const line of label.querySelectorAll("span")) {
        const measured = ratio(line);
        expect(
          measured,
          `"${line.textContent}" measured ${measured.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      }
      await page.screenshot({ path: shot(`${theme}-1280-collapsed-tooltip`) });

      await userEvent.hover(seating());
      await vi.waitFor(() => expect(tip()?.textContent).toBe("SeatingIncluded with Gold"));
      const tier = tip()!.querySelectorAll("span")[1]!;
      const measured = ratio(tier);
      expect(measured, `tier line measured ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
      expectOnTop(tip()!, "the Seating label");
    });
  }

  for (const theme of ["light", "dark"] as const) {
    it(`heads the sections in small caps and thins them to a rule when collapsed, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      await ready(renderPage());
      const plan = within(nav()).getByRole("heading", { level: 2, name: "Planning" });
      const dividers = () => [...nav().querySelectorAll<HTMLElement>("[data-rail-divider]")];
      expect(getComputedStyle(plan).textTransform).toBe("uppercase");
      expect(getComputedStyle(labelOf(row(/^Guests/))).textTransform).toBe("none");
      expect(getComputedStyle(labelOf(row(/^Guests/))).letterSpacing).toBe("normal");
      expect(dividers().every((rule) => !rule.checkVisibility())).toBe(true);
      const footer = nav().querySelector<HTMLElement>("[data-rail-plan]")!;
      expect(footer.textContent).toBe("Gold plan·Upgrade");
      await restPointer();
      const upgradeLink = within(footer).getByRole("button", {
        name: "Upgrade to the Crimson plan",
      });
      expect(upgradeLink.matches(":hover")).toBe(false);
      expect(getComputedStyle(upgradeLink).textDecorationLine).toBe("underline");
      expect(box(row("Settings")).top).toBeGreaterThan(box(footer).bottom);
      const rule = getComputedStyle(footer.parentElement!.parentElement!);
      expect(rule.borderTopWidth).toBe("1px");
      await page.screenshot({ path: shot(`${theme}-1280-sections`) });

      toggle().click();
      flush();
      const sliding = rail()
        .getAnimations()
        .filter((part) => part instanceof CSSTransition);
      for (const part of sliding) {
        part.pause();
        part.currentTime = Number(part.effect!.getComputedTiming().endTime) / 2;
      }
      expect(width(rail()), "the rail is mid-slide").toBeGreaterThan(COLLAPSED);
      expect(width(rail())).toBeLessThan(EXPANDED);
      for (const each of dividers()) expect(width(each), "a rule mid-slide").toBe(18);
      for (const part of sliding) part.play();
      await expect.poll(() => width(rail())).toBe(COLLAPSED);
      expect(box(plan).width).toBeLessThanOrEqual(1);
      expect(dividers()).toHaveLength(2);
      for (const each of dividers()) {
        expect(each.checkVisibility()).toBe(true);
        expect(box(each).height).toBe(1);
        expect(box(each).left).toBe(box(glyph(row("Overview"))).left);
        expect(box(each).right).toBe(box(glyph(row("Overview"))).right);
      }
      expect(screen.queryByRole("button", { name: /^Upgrade to the/ })).toBeNull();
      expect(box(labelOf(footer)).width).toBe(0);
      expect(footer.scrollWidth).toBeLessThanOrEqual(footer.clientWidth);
      expect(footer.textContent).toBe("Gold plan");
      expect(box(glyph(footer)).left).toBe(box(glyph(row("Settings"))).left);
      await userEvent.hover(footer);
      await vi.waitFor(() => expect(tip()?.textContent).toBe("Gold plan"));
      expectOnTop(tip()!, "the plan's label");
      await page.screenshot({ path: shot(`${theme}-1280-sections-collapsed`) });
    });
  }

  it("shows an open row's hint on hover and on keyboard focus, and reads it once", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage(12, "ivory"));

    await userEvent.hover(row("Overview"));
    await vi.waitFor(() => expect(tip()?.textContent).toBe("Your wedding at a glance"));
    expectOnTop(tip()!, "the open row's hint");
    expect(await describedAs("Overview")).toBe("Your wedding at a glance");
    expect(await readOut("Your wedding at a glance")).toBe(0);

    await restPointer();
    await vi.waitFor(() => expect(tip()).toBeNull());
    toggle().focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(row("Overview"));
    await vi.waitFor(() => expect(tip()?.textContent).toBe("Your wedding at a glance"));

    expect(rail().querySelector("[title]")).toBeNull();
  });

  it("names a collapsed row by its label and describes it by its hint, once", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage(12, "ivory"));

    expect(await describedAs("Overview")).toBe("Your wedding at a glance");
    expect(await describedAs("Collapse sidebar")).toBe("");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");

    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.tab();
    expect(document.activeElement).toBe(toggle());
    await userEvent.tab();
    expect(document.activeElement).toBe(row("Overview"));

    await slide(COLLAPSED);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(toggle().getAttribute("aria-controls")!)).toBe(nav());
    expect(row("Overview").hasAttribute("title")).toBe(false);
    expect(await describedAs("Overview")).toBe("Your wedding at a glance");
    expect(await describedAs("Expand sidebar")).toBe("");

    await userEvent.hover(row("Overview"));
    await openTip();
    expect(await describedAs("Overview")).toBe("Your wedding at a glance");
    expect(await readOut("Your wedding at a glance")).toBe(0);
    expect(await readOut("Overview")).toBe(1);

    await userEvent.hover(seating());
    await vi.waitFor(() => expect(tip()?.textContent).toContain("Seating"));
    expect(await describedAs("Seating — locked. Included with Gold.")).toBe("");

    await userEvent.hover(toggle());
    await vi.waitFor(() => expect(tip()?.textContent).toBe("Expand sidebar"));
    expect(await describedAs("Expand sidebar")).toBe("");
  });

  it("opens and closes a locked row's card on a press, keeps the labels off it, and opens none on a resting pointer", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage(12, "ivory"));
    await slide(COLLAPSED);
    await restPointer();
    await vi.waitFor(() => expect(tip()).toBeNull());

    await userEvent.click(seating());
    await vi.waitFor(() => expect(upgrade()).not.toBeNull());
    await pause(700);
    expect(tip()).toBeNull();

    await userEvent.hover(row("Overview"));
    await pause(700);
    expect(tip()).toBeNull();
    await userEvent.hover(toggle());
    await pause(700);
    expect(tip()).toBeNull();
    expect(upgrade()).not.toBeNull();

    await userEvent.click(main(), IN_MARGIN);
    await vi.waitFor(() => expect(upgrade()).toBeNull());
    await pause(700);
    expect(tip()).toBeNull();

    await userEvent.hover(seating());
    await openTip();
    await userEvent.click(seating());
    await vi.waitFor(() => expect(upgrade()).not.toBeNull());
    expect(tip()).toBeNull();

    await userEvent.click(seating());
    await vi.waitFor(() => expect(upgrade()).toBeNull());
    await pause(3_400);
    expect(upgrade()).toBeNull();

    seating().focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(document.activeElement).toBe(upgrade()));
    expect(tip()).toBeNull();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.activeElement).toBe(seating()));
    await vi.waitFor(() => expect(tip()?.textContent).toBe("SeatingIncluded with Gold"));
    seating().blur();
    await vi.waitFor(() => expect(tip()).toBeNull());
  });

  it("takes a row's label away in one frame with a transition running inside it", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage());
    await slide(COLLAPSED);
    await userEvent.hover(row("Overview"));
    const label = await openTip();
    expect(getComputedStyle(label).animationName).toBe("rail-tip-in");

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      label.classList.add("slow-fade");
      void getComputedStyle(label).opacity;
      label.style.opacity = "0.5";
      expect(label.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(label.checkVisibility()).toBe(false);
    } finally {
      slow.remove();
    }
  });

  it("goes straight to the narrow rail for a reader who asked for no motion", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await page.viewport(1280, 800);
    await ready(renderPage());
    toggle().click();
    expect(width(rail())).toBe(EXPANDED);
    for (let i = 0; i < 4 && width(rail()) !== COLLAPSED; i++) await nextFrame();
    expect(width(rail())).toBe(COLLAPSED);
    expect(rail().getAnimations()).toHaveLength(0);
  });

  it("fades the labels in after a press, and never on a page that loads expanded", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage());
    const fades = () =>
      labelOf(row("Overview"))
        .getAnimations()
        .map((animation) => (animation as CSSAnimation).animationName);
    expect(fades()).toEqual([]);
    await slide(COLLAPSED);
    toggle().click();
    flush();
    expect(fades()).toEqual(["rail-label-in"]);
    await expect.poll(() => width(rail())).toBe(EXPANDED);
  });

  it("fades nothing when the window opens or collapses it, even after a press", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage());
    await slide(COLLAPSED);
    await slide(EXPANDED);
    const arriving = () =>
      [...rail().querySelectorAll("*")].flatMap((el) =>
        el
          .getAnimations()
          .map((animation) => (animation as CSSAnimation).animationName)
          .filter((name) => name !== undefined && name !== ""),
      );
    await expect.poll(arriving).toEqual([]);
    const seen = new Set<string>();
    const watch = (event: AnimationEvent) => {
      if (rail().contains(event.target as Node)) seen.add(event.animationName);
    };
    document.addEventListener("animationstart", watch, true);
    try {
      await page.viewport(1100, 800);
      await expect.poll(() => width(rail())).toBe(COLLAPSED);
      await page.viewport(1300, 800);
      await expect.poll(() => width(rail())).toBe(EXPANDED);
      await nextFrame();
      await nextFrame();
      expect([...seen]).toEqual([]);
    } finally {
      document.removeEventListener("animationstart", watch, true);
    }
  });

  it("shows labels on a wedding with no locked module", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage(12, "crimson"));
    await slide(COLLAPSED);
    await userEvent.hover(row("Vendors"));
    await vi.waitFor(() => expect(tip()?.textContent).toBe("VendorsFind vendors and talk to them"));
  });

  it("slides on a press, both ways, and never when the shell crosses a width step", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage());
    let slides = 0;
    let landed = 0;
    const onRail = (event: TransitionEvent) =>
      event.target === rail() && event.propertyName === "width";
    const count = (event: TransitionEvent) => {
      if (onRail(event)) slides += 1;
    };
    const land = (event: TransitionEvent) => {
      if (onRail(event)) landed += 1;
    };
    document.addEventListener("transitionrun", count, true);
    document.addEventListener("transitionend", land, true);
    try {
      await page.viewport(1000, 800);
      await expect.poll(() => width(rail())).toBe(COLLAPSED);
      expect(slides, "the window collapsed it, so nothing slid").toBe(0);
      await slide(208);
      await slide(COLLAPSED);
      await expect.poll(() => landed).toBe(2);
      await page.viewport(1280, 800);
      await expect.poll(() => width(rail())).toBe(EXPANDED);
      await nextFrame();
      await nextFrame();
      expect(slides).toBe(2);
    } finally {
      document.removeEventListener("transitionrun", count, true);
      document.removeEventListener("transitionend", land, true);
    }
  });
});

describe.runIf(import.meta.env.VITE_RAIL_SLIDE_BENCH === "1")("rail slide cost", () => {
  it("slides, frame by frame, over 300 guests, from stacked rows to a table and back", async ({
    annotate,
  }) => {
    await page.viewport(1280, 800);
    await ready(renderPage(300));

    async function record(to: number) {
      const deltas: number[] = [];
      const widths: number[] = [];
      toggle().click();
      let last = performance.now();
      for (let i = 0; i < 60 && widths.at(-1) !== to; i++) {
        await nextFrame();
        const now = performance.now();
        deltas.push(now - last);
        last = now;
        widths.push(width(rail()));
      }
      return { deltas, widths };
    }
    const summary = (label: string, { deltas }: { deltas: number[] }) => {
      const sorted = deltas.toSorted((a, b) => a - b);
      return `${label}: ${deltas.length} frames, longest ${sorted.at(-1)!.toFixed(1)}ms, median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}ms`;
    };

    const rows = () =>
      `${drawn().length} ${document.querySelector("tbody > tr[data-row-key]") ? "in the table" : "stacked"}`;
    const open = rows();
    const collapse = await record(COLLAPSED);
    await restPointer();
    const closed = rows();
    const expand = await record(EXPANDED);
    await annotate(
      `${rangeTotal()} guests, drawn ${open}, then ${closed}, then ${rows()}. ${summary("collapse", collapse)}; ${summary("expand", expand)}`,
    );

    for (const run of [collapse, expand]) {
      expect(run.widths.some((w) => w > COLLAPSED + 1 && w < EXPANDED - 1)).toBe(true);
    }
    expect(collapse.widths.at(-1)).toBe(COLLAPSED);
    expect(expand.widths.at(-1)).toBe(EXPANDED);
  });
});

describe("on a phone", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`ignores a stored collapsed rail: the menu shows every label, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      localStorage.setItem(RAIL_PREFERENCE_KEY, "collapsed");
      await page.viewport(390, 844);
      await ready(renderPage(12, "ivory"));
      expect(screen.queryByRole("button", { name: /sidebar$/ })).toBeNull();
      await page.screenshot({ path: shot(`${theme}-390-closed`) });

      await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
      const sheet = await vi.waitFor(() => screen.getByRole("dialog", { name: "Wedding modules" }));
      await expect.poll(() => sheet.hasAttribute("data-starting-style")).toBe(false);
      await Promise.all(sheet.getAnimations().map((animation) => animation.finished));
      for (const label of ["Overview", "Guests", "Settings"]) {
        expect(width(within(sheet).getByText(label))).toBeGreaterThan(20);
      }
      const overviewTile = within(sheet).getByRole("button", { name: /^Overview/ });
      expect(box(labelOf(overviewTile)).top - box(glyph(overviewTile)).bottom).toBeCloseTo(8, 1);
      within(sheet)
        .getByRole("button", { name: /^Seating — locked/ })
        .focus();
      await pause(400);
      expect(tip()).toBeNull();
      await restOffTiles(sheet);
      await page.screenshot({ path: shot(`${theme}-390-sheet`) });
    });
  }
});

describe("the rail on a short window", () => {
  afterEach(() => resetViewCaches());
  const scroller = () => rail().querySelector<HTMLElement>("[data-rail-scroll]")!;
  const fade = () =>
    Number(getComputedStyle(rail().querySelector("[data-rail-fade]")!, "::after").opacity);

  for (const [theme, w, h] of [
    ["light", 1366, 657],
    ["light", 1280, 600],
    ["dark", 1366, 657],
    ["dark", 1280, 600],
  ] as const) {
    it(`keeps the footer in the window at ${w}×${h}, the rows scrolling above it under a fade, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(w, h);
      resetViewCaches();
      await ready(renderPage(300));
      const footer = nav().querySelector<HTMLElement>("[data-rail-plan]")!;
      expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight);
      for (const at of [0, 0.5]) {
        window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * at);
        await nextFrame();
        expect(box(footer).top, `plan line at ${at}`).toBeGreaterThanOrEqual(0);
        expect(box(row("Settings")).bottom, `Settings at ${at}`).toBeLessThanOrEqual(innerHeight);
      }
      await expect.poll(fade).toBe(1);
      const band = getComputedStyle(rail().querySelector("[data-rail-fade]")!, "::after");
      expect(band.backgroundColor, "the band is the page's ground").toBe(
        getComputedStyle(document.body).backgroundColor,
      );
      await page.screenshot({ path: shot(`${theme}-${w}x${h}-rail-fade`), element: rail() });

      scroller().scrollTop = scroller().scrollHeight;
      await expect.poll(fade).toBe(0);
      expect(box(row("Registry")).bottom).toBeLessThanOrEqual(box(footer).top);
      await page.screenshot({ path: shot(`${theme}-${w}x${h}-rail-end`), element: rail() });
    });
  }

  it("shows no scrollbar on the scrolled rail, even where scrollbars take room", async ({
    annotate,
  }) => {
    await page.viewport(1280, 600);
    resetViewCaches();
    await ready(renderPage(300));
    const control = document.createElement("div");
    control.style.cssText =
      "position: fixed; top: 0; left: 0; width: 100px; height: 50px; overflow-y: scroll";
    control.innerHTML = "<div style='height: 200px'></div>";
    document.body.append(control);
    const gutter = control.offsetWidth - control.clientWidth;
    control.remove();
    await annotate(`this engine's scrollbar takes ${gutter}px`);
    expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight);
    expect(getComputedStyle(scroller()).scrollbarWidth).toBe("none");
    expect(scroller().offsetWidth - scroller().clientWidth).toBe(0);
    expect(box(row(/^Guests/)).width).toBe(box(row("Settings")).width);
  });

  it("draws no fade and no scrollbar where the rail fits, at 1280×800", async () => {
    document.documentElement.dataset.theme = "light";
    await page.viewport(1280, 800);
    resetViewCaches();
    await ready(renderPage(300));
    expect(scroller().scrollHeight).toBeLessThanOrEqual(scroller().clientHeight);
    expect(scroller().offsetWidth - scroller().clientWidth).toBe(0);
    expect(fade()).toBe(0);
    await page.screenshot({ path: shot("light-1280x800-rail"), element: rail() });
  });
});

describe("the pill across the groups", () => {
  it("lands on the open row in each group and in the footer", async () => {
    await page.viewport(1280, 800);
    const [active, setActive] = createSignal<Module>("overview");
    render(() => (
      <div class="@container/shell" style={{ width: "1200px" }}>
        <div class={BESIDE_RAIL}>
          <ModuleSidebar
            weddingId="wed_1"
            weddingSlug="rosa-and-viktor"
            canManage={false}
            active={active()}
            tier="crimson"
            onSelect={setActive}
          />
        </div>
      </div>
    ));
    const pill = () =>
      [...nav().querySelectorAll<HTMLElement>("span[aria-hidden='true'][style]")].find(
        (each) => each.style.opacity === "1",
      )!;
    for (const name of ["Budget", "Registry", "Settings", "Events"]) {
      await userEvent.click(row(name));
      await vi.waitFor(() => {
        expect(row(name).getAttribute("aria-current")).toBe("page");
        const at = box(pill());
        const want = box(row(name));
        expect(Math.round(at.top)).toBe(Math.round(want.top));
        expect(Math.round(at.height)).toBe(Math.round(want.height));
      });
    }
  });
});

describe("the menu on a narrow phone", () => {
  for (const [w, h] of [
    [320, 568],
    [375, 667],
  ] as const) {
    it(`fits every group on one screen at ${w}×${h}, each tile's word whole`, async () => {
      await page.viewport(w, h);
      await ready(renderPage());
      await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
      const sheet = await vi.waitFor(() => screen.getByRole("dialog", { name: "Wedding modules" }));
      await expect.poll(() => sheet.hasAttribute("data-starting-style")).toBe(false);
      await Promise.all(sheet.getAnimations().map((animation) => animation.finished));
      for (const list of within(sheet).getAllByRole("list")) {
        const tops = new Set(
          [...list.querySelectorAll("li")].map((li) => Math.round(li.getBoundingClientRect().top)),
        );
        expect(tops.size, "one row per group").toBe(1);
      }
      for (const tile of within(sheet)
        .getAllByRole("button")
        .filter((b) => b.closest("li"))) {
        const word = labelOf(tile);
        expect(word.scrollWidth, `${word.textContent} spills`).toBeLessThanOrEqual(
          word.clientWidth,
        );
      }
      const tiles = within(sheet)
        .getAllByRole("button")
        .filter((b) => b.closest("li"));
      expect(box(tiles.at(-1)!).bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(box(sheet).top).toBeGreaterThanOrEqual(0);
      await restOffTiles(sheet);
      await page.screenshot({ path: shot(`light-${w}-sheet`) });
    });
  }
});

describe("the bar at the foot", () => {
  const bar = () => document.querySelector<HTMLElement>("nav[aria-label='Main modules']");
  const tabBarOn = () => document.documentElement.hasAttribute("data-tab-bar");

  it("draws no bar and sets no foot when the rail shows", async () => {
    await page.viewport(1280, 800);
    await ready(renderPage());
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(tabBarOn()).toBe(false);
    expect(getComputedStyle(document.documentElement).getPropertyValue("--foot-h").trim()).toBe(
      "0px",
    );
  });

  it("stands what is fixed to the foot on the bar, and closes the menu on widening", async () => {
    await page.viewport(390, 844);
    await ready(renderPage());
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    expect(tabBarOn()).toBe(true);
    const probe = document.createElement("div");
    probe.style.cssText = "position: fixed; left: 0; right: 0; height: 10px; bottom: var(--foot-h)";
    document.body.append(probe);
    const barTop = bar()!.getBoundingClientRect().top;
    expect(Math.abs(probe.getBoundingClientRect().bottom - barTop)).toBeLessThanOrEqual(1);
    probe.remove();
    const toaster = document.createElement("div");
    toaster.className = "ui-toaster--bottom-right";
    toaster.style.cssText = "position: fixed; height: 10px; width: 10px";
    document.body.append(toaster);
    expect(Math.abs(toaster.getBoundingClientRect().bottom - barTop)).toBeLessThanOrEqual(1);
    toaster.remove();

    await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
    await vi.waitFor(() => screen.getByRole("dialog", { name: "Wedding modules" }));
    await page.viewport(1280, 800);
    await vi.waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull(),
    );
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(tabBarOn()).toBe(false);
  });
});

import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import BudgetView from "../../src/components/BudgetView";
import ChecklistView from "../../src/components/ChecklistView";
import TopBar from "../../src/components/TopBar";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { addDays, localDay } from "../../src/lib/days";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetStarterPreview } from "../../src/lib/starter-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { createChecklistServer, seat, taskRow, WEDDING } from "../test-support/checklist-server";
import { dateButton, pickDay } from "../test-support/date-picker";
import { expectMovement, ranToEnd, readHeld } from "../test-support/movement";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";
import { createVendorBudgetServer, lineRow } from "../test-support/vendor-budget-server";

let authFetch: (url: string, init?: RequestInit) => Promise<Response>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => authFetch(url, init),
  }),
}));

const SHOTS = "../../../../e2e-artifacts/cire-host";
const inDays = (days: number) => addDays(localDay(epochMilliseconds()), days);
const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  __resetStarterPreview();
  document.documentElement.style.setProperty("--motion-scale", "4");
});

afterEach(async () => {
  resetToasts();
  cleanup();
  window.scrollTo(0, 0);
  document.body.style.paddingBottom = "";
  document.documentElement.style.removeProperty("--motion-scale");
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

const item = (id: string, category: string, name: string) =>
  lineRow({ id, category, name, quotedMinor: null, estimateMinor: 200_000 });
const VENUES = [item("hall", "venue", "Hall hire"), item("chapel", "venue", "Chapel")];
const FLOWERS = item("flowers", "florals", "Flowers");

async function showBudget(items = [...VENUES, FLOWERS], width = 1280, height = 900) {
  const server = createVendorBudgetServer();
  server.state.items = [...items];
  server.state.budgetTotalMinor = 4_000_000;
  authFetch = server.authFetch;
  await page.viewport(width, height);
  render(() => (
    <>
      <PanelShell>
        <BudgetView weddingId={WEDDING} canEdit canManage />
      </PanelShell>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
  await screen.findByRole("heading", { name: "Where it goes" });
  await settle();
  return server;
}

async function showChecklist(tasks: ReturnType<typeof taskRow>[], width = 1280, height = 900) {
  const server = createChecklistServer(tasks);
  authFetch = server.authFetch;
  await page.viewport(width, height);
  render(() => (
    <PanelShell>
      <ChecklistView weddingId={WEDDING} canEdit />
    </PanelShell>
  ));
  await screen.findByRole("button", { name: "Add task" });
  await settle();
  return server;
}
const DATED = () => [
  taskRow({ id: "cake", title: "Order the cake", dueAt: inDays(5) }),
  taskRow({ id: "cars", title: "Hire the cars", dueAt: inDays(20) }),
];

const nameIn = (id: string) => document.querySelector<HTMLElement>(`[data-pick="${id}"]`);
const named = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("li [data-pick]")].find(
    (button) => button.textContent === name,
  );
const line = (id: string) => nameIn(id)!.closest("li")!;
const serviceOf = (name: string) =>
  [...document.querySelectorAll("section h4")]
    .find((heading) => heading.textContent === name)!
    .closest("section")!;

async function fillItem(name: string, service?: string) {
  await userEvent.click(screen.getByRole("button", { name: "Add item", expanded: false }));
  await userEvent.fill(screen.getByLabelText("Item"), name);
  if (service) await userEvent.selectOptions(screen.getByLabelText("Service"), service);
  return screen.getByRole("button", { name: "Add to budget" });
}

async function fillTask(title: string, days: number | null) {
  await userEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
  const form = await screen.findByRole("form", { name: "Add a task" });
  await userEvent.fill(within(form).getByLabelText("Task"), title);
  if (days !== null) {
    pickDay(dateButton("Due", form), inDays(days));
    await settle();
  }
  return within(form).getByRole("button", { name: "Add task" });
}

async function firstFrameOf(name: string): Promise<HTMLElement> {
  const until = performance.now() + 4000;
  while (named(name) === undefined) {
    if (performance.now() > until) throw new Error(`${name} never came`);
    await nextFrame();
  }
  return named(name)!.closest("li")!;
}

const atRest = (row: HTMLElement) =>
  waitFor(
    () => {
      if (getComputedStyle(row).animationName !== "none") throw new Error("still opening");
    },
    { timeout: 5000 },
  );

interface Frame {
  height: number;
  gap: number;
  words: number;
}

interface Added {
  press: HTMLElement;
  name: string;
  above: () => Element;
  below: () => Element;
}

async function sample({ press, name, above, below }: Added) {
  const rest = below().getBoundingClientRect().top - above().getBoundingClientRect().bottom;
  press.click();
  const li = await firstFrameOf(name);
  const frames: Frame[] = [];
  const read = (): Frame => {
    const upper = above().getBoundingClientRect().bottom;
    return {
      height: li.getBoundingClientRect().height,
      gap: below().getBoundingClientRect().top - upper - rest,
      words: named(name)!.getBoundingClientRect().top - upper,
    };
  };
  const look = () => frames.push(read());
  look();
  const runs = li.getAnimations();
  const passed = readHeld(runs, read);
  const wholeOpening = ranToEnd(runs);
  while (li.getAnimations().length > 0) {
    await nextFrame();
    look();
  }
  expect(await wholeOpening, "the opening reaches its end").toBe(true);
  await settle();
  look();
  return { li, passed, frames };
}

async function linesBetween(upper: Element, lower: Element, ruled: Element): Promise<number[]> {
  const screenful = document.createElement("div");
  screenful.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(screenful);
  const { width, height } = screenful.getBoundingClientRect();
  const shot = await page.screenshot({ base64: true, element: screenful, save: false });
  screenful.remove();
  const image = new Image();
  image.src = `data:image/png;base64,${shot}`;
  await image.decode();
  const scale = devicePixelRatio;
  expect([image.width, image.height]).toEqual([width * scale, height * scale]);
  const canvas = new OffscreenCanvas(image.width, image.height);
  const pen = canvas.getContext("2d")!;
  pen.drawImage(image, 0, 0);
  const box = upper.getBoundingClientRect();
  const x = Math.round((box.left + 5) * scale);
  const at = (y: number) =>
    Array.from(pen.getImageData(x, Math.round(y * scale), 1, 1).data.slice(0, 3));
  const apart = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));
  const ink = at(ruled.getBoundingClientRect().top);
  const ground = at(box.top + box.height / 2);
  const isLine = (y: number) =>
    apart(at(y), ink) < 5 || apart(at(y), ground) > apart(ink, ground) + 5;
  const from = box.top + box.height / 2;
  const to = Math.min(lower.getBoundingClientRect().top + 20, window.innerHeight);
  const lines: number[] = [];
  for (let y = from, on = false; y < to; y += 1 / scale) {
    const now = isLine(y);
    if (now && !on) lines.push(0);
    if (now) lines[lines.length - 1]! += 1 / scale;
    on = now;
  }
  return lines;
}

const hold = (el: Element, share: number) => {
  for (const run of el.getAnimations()) {
    run.pause();
    run.currentTime = Number(run.effect!.getComputedTiming().endTime) * share;
  }
};
const release = (el: Element) => {
  for (const run of el.getAnimations()) run.finish();
};

const PAGES = [390, 1280].flatMap((width) =>
  (["Budget", "Checklist"] as const).map((where) => [where, width] as const),
);

async function addTo(where: "Budget" | "Checklist", width: number) {
  if (where === "Budget") {
    await showBudget(undefined, width);
    const press = await fillItem("Marquee");
    return {
      press,
      name: "Marquee",
      above: () => line("chapel"),
      below: () => serviceOf("Florals"),
      ruled: () => line("chapel"),
    };
  }
  await showChecklist(
    [taskRow({ id: "invites", title: "Print the invites", dueAt: inDays(3) }), ...DATED()],
    width,
  );
  const press = await fillTask("Choose the rings", 10);
  return {
    press,
    name: "Choose the rings",
    above: () => line("cake"),
    below: () => line("cars"),
    ruled: () => line("cake"),
  };
}

describe("a line added to a list", () => {
  it.each(PAGES)("opens a gap and is uncovered in it, on %s at %ipx", async (where, width) => {
    const { li, passed, frames } = await sample(await addTo(where, width));
    const first = frames[0]!;
    const last = frames.at(-1)!;
    expect(first.height, "the new row's height on its first frame").toBe(0);
    expect(Math.abs(first.gap), "the gap on its first frame").toBeLessThanOrEqual(1);
    expect(last.height).toBeGreaterThan(40);
    expectMovement(
      0,
      passed.map(({ height }) => height),
      last.height,
    );
    for (const seen of [passed, frames]) {
      for (const [i, frame] of seen.entries()) {
        const before = seen[i - 1] ?? frame;
        expect(frame.gap, `frame ${i}: the lower line`).toBeGreaterThanOrEqual(before.gap - 0.5);
        expect(Math.abs(frame.words - first.words), `frame ${i}: the words`).toBeLessThanOrEqual(
          0.5,
        );
      }
    }
    expect(getComputedStyle(li).animationName).toBe("none");
    expect(getComputedStyle(li).opacity).toBe("1");
  });

  it.each(PAGES)(
    "shows one line where it opens, and one each side, on %s at %ipx",
    async (where, width) => {
      const { press, name, above, below, ruled } = await addTo(where, width);
      press.click();
      const li = await firstFrameOf(name);
      hold(li, 0);
      expect(await linesBetween(above(), below(), ruled()), "at first").toEqual([1]);
      hold(li, 0.08);
      await pictureViewport(`${SHOTS}/new-line/${where.toLowerCase()}-half-open-${width}.png`);
      expect(await linesBetween(above(), below(), ruled()), "half open").toEqual([1, 1]);
      release(li);
      await userEvent.click(named(name)!);
      await settle();
      expect(await linesBetween(above(), below(), ruled()), "at rest").toEqual([1, 1]);
    },
  );

  it.each(PAGES)("is whole at once with reduced motion, on %s at %ipx", async (where, width) => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    const { frames } = await sample(await addTo(where, width));
    expect(frames[0]!.height).toBeGreaterThan(40);
    expect(Math.abs(frames[0]!.height - frames.at(-1)!.height)).toBeLessThanOrEqual(1);
  });

  it("draws the line under it itself while nothing follows it", async () => {
    await showBudget(VENUES);
    const press = await fillItem("Marquee");
    press.click();
    const li = await firstFrameOf("Marquee");
    hold(li, 0.3);
    expect(li.nextElementSibling).toBeNull();
    expect(getComputedStyle(li).boxShadow).toContain("0px 1px 0px 0px");
    release(li);
    await waitFor(() => expect(getComputedStyle(li).boxShadow).toBe("none"));
  });

  it("opens beside another that is still opening", async () => {
    document.documentElement.style.setProperty("--motion-scale", "30");
    await showBudget();
    (await fillItem("Marquee")).click();
    const first = await firstFrameOf("Marquee");
    hold(first, 0.3);
    (await fillItem("Garden")).click();
    const second = await firstFrameOf("Garden");
    expect(second.getBoundingClientRect().height).toBe(0);
    expect(first.getAnimations(), "the first is still opening").toHaveLength(1);
    expect(first.getBoundingClientRect().height).toBeGreaterThan(0);
    for (const li of [first, second]) release(li);
    await Promise.all([first, second].map(atRest));
    for (const li of [first, second]) {
      expect(li.getBoundingClientRect().height).toBeGreaterThan(40);
      expect(getComputedStyle(li).animationName).toBe("none");
    }
  });

  it("is brought to the middle of the window before it opens, when it lands outside it", async () => {
    const many = Array.from({ length: 24 }, (_, i) => item(`v${i}`, "venue", `Hall ${i}`));
    await showBudget([...many, FLOWERS], 1280, 500);
    document.body.style.paddingBottom = "1000px";
    const press = await fillItem("Marquee");
    expect(window.scrollY).toBe(0);
    press.click();
    const li = await firstFrameOf("Marquee");
    expect(li.getBoundingClientRect().height).toBe(0);
    expect(Math.abs(li.getBoundingClientRect().top - 250)).toBeLessThanOrEqual(60);
  });

  it("does not move a window it lands inside", async () => {
    await showBudget(undefined, 1280, 900);
    document.body.style.paddingBottom = "2000px";
    window.scrollTo(0, 40);
    (await fillItem("Marquee")).click();
    await firstFrameOf("Marquee");
    expect(window.scrollY).toBe(40);
  });
});

describe("a line with no list of its own to join", () => {
  it("opens its whole service, heading and row together", async () => {
    await showBudget(VENUES);
    (await fillItem("Peonies", "florals")).click();
    const li = await firstFrameOf("Peonies");
    const service = serviceOf("Florals");
    expect(service.getBoundingClientRect().height).toBe(0);
    expect(li.getAnimations()).toHaveLength(0);
    hold(service, 0.3);
    const heading = within(service).getByRole("heading", { name: "Florals" });
    expect(heading.getBoundingClientRect().top).toBeGreaterThan(
      line("chapel").getBoundingClientRect().bottom,
    );
    release(service);
    await atRest(service);
    expect(getComputedStyle(service).animationName).toBe("none");
    expect(service.getBoundingClientRect().height).toBeGreaterThan(40);
  });

  it("takes the empty page's place whole, as the first item of all", async () => {
    await showBudget([]);
    (await fillItem("Marquee")).click();
    const li = await firstFrameOf("Marquee");
    expect(li.getBoundingClientRect().height).toBeGreaterThan(40);
    expect(li.getAnimations()).toHaveLength(0);
    expect(serviceOf("Venue").getAnimations()).toHaveLength(0);
  });

  it("takes the empty page's place whole, as the first task of all", async () => {
    await showChecklist([]);
    (await fillTask("Choose the rings", 10)).click();
    const li = await firstFrameOf("Choose the rings");
    expect(li.getBoundingClientRect().height).toBeGreaterThan(40);
    expect(li.getAnimations()).toHaveLength(0);
  });

  it("opens a closed month and does not open a second time inside it", async () => {
    await showChecklist([
      ...DATED(),
      taskRow({ id: "seats", title: "Draw the seating", dueAt: inDays(200) }),
    ]);
    const month = [...document.querySelectorAll<HTMLElement>("[data-fold]")][0]!;
    expect(month.getAttribute("aria-expanded")).toBe("false");
    (await fillTask("Choose the rings", 200)).click();
    const li = await firstFrameOf("Choose the rings");
    expect(month.getAttribute("aria-expanded")).toBe("true");
    expect(li.getAnimations()).toHaveLength(0);
    expect(li.closest("section")!.getAnimations({ subtree: true }).length).toBeGreaterThan(0);
    await settle();
    expect(li.getBoundingClientRect().height).toBeGreaterThan(40);
  });

  it("opens in a month that is open already", async () => {
    await showChecklist([
      ...DATED(),
      taskRow({ id: "seats", title: "Draw the seating", dueAt: inDays(200) }),
    ]);
    await userEvent.click([...document.querySelectorAll<HTMLElement>("[data-fold]")][0]!);
    await settle();
    (await fillTask("Choose the rings", 200)).click();
    const li = await firstFrameOf("Choose the rings");
    expect(li.getBoundingClientRect().height).toBe(0);
  });

  it("leaves the opening to the first column, where that opens for it", async () => {
    await showChecklist(
      [taskRow({ id: "seats", title: "Draw the seating", dueAt: inDays(200) })],
      1600,
    );
    (await fillTask("Choose the rings", 10)).click();
    const li = await firstFrameOf("Choose the rings");
    expect(li.getBoundingClientRect().height).toBeGreaterThan(40);
    expect(li.getAnimations()).toHaveLength(0);
  });
});

it("still fades in, whole, when Undo puts it back", async () => {
  await showBudget();
  await userEvent.click(nameIn("chapel")!);
  await userEvent.click(await screen.findByRole("button", { name: "Delete item" }));
  await waitFor(() => expect(nameIn("chapel")).toBeNull());
  screen.getByRole("button", { name: /^Undo/ }).click();
  const li = await firstFrameOf("Chapel");
  expect(getComputedStyle(li).animationName).toBe("row-return");
  expect(li.getBoundingClientRect().height).toBeGreaterThan(40);
});

describe("a line that leaves its list before it is whole", () => {
  async function addForSam() {
    const server = createChecklistServer([
      taskRow({
        id: "cake",
        title: "Order the cake",
        dueAt: inDays(5),
        assigneeHostIds: ["whost_sam"],
      }),
      ...DATED().slice(1),
    ]);
    server.state.hosts = [seat("Sam")];
    authFetch = server.authFetch;
    await page.viewport(1280, 900);
    render(() => (
      <PanelShell>
        <ChecklistView weddingId={WEDDING} canEdit />
      </PanelShell>
    ));
    await screen.findByRole("combobox", { name: /^Whose tasks: / });
    await settle();
    (await fillTask("Choose the rings", 10)).click();
    return firstFrameOf("Choose the rings");
  }

  async function choose(name: RegExp) {
    screen.getByRole("combobox", { name: /^Whose tasks: / }).click();
    (await screen.findByRole("option", { name })).click();
  }

  async function awayAndBack() {
    await choose(/^Sam/);
    await waitFor(() => expect(named("Choose the rings")).toBeUndefined());
    await choose(/^Everyone/);
    return firstFrameOf("Choose the rings");
  }

  it("is whole when it comes back, and does not open again", async () => {
    document.documentElement.style.setProperty("--motion-scale", "30");
    const li = await addForSam();
    hold(li, 0.3);
    expect(li.getAnimations(), "still opening").toHaveLength(1);
    const back = await awayAndBack();
    expect(back).not.toBe(li);
    expect(back.className).not.toContain("row-open");
    expect(back.getAnimations()).toHaveLength(0);
    expect(back.getBoundingClientRect().height).toBeGreaterThan(40);
  });

  it("has come in once with reduced motion, and does not open when motion is back on", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    const li = await addForSam();
    await waitFor(() => expect(li.className).not.toContain("row-open"));
    await commands.emulateMedia({ reducedMotion: "no-preference" });
    const back = await awayAndBack();
    expect(back.className).not.toContain("row-open");
    expect(back.getAnimations()).toHaveLength(0);
  });
});

describe("a line added while the page is scrolled, under the portal's top bar", () => {
  const nothing = () => {};

  async function underTheBar(where: "Budget" | "Checklist", width: number) {
    if (where === "Budget") {
      const server = createVendorBudgetServer();
      server.state.items = [...VENUES, FLOWERS];
      server.state.budgetTotalMinor = 4_000_000;
      authFetch = server.authFetch;
    } else {
      authFetch = createChecklistServer(DATED()).authFetch;
    }
    await page.viewport(width, 844);
    render(() => (
      <div class="@container/frame">
        <div class="chrome-scope contents">
          <TopBar
            session={null}
            wedding={null}
            weddings={[]}
            sectionLabel={where}
            onWedding={nothing}
            onAll={nothing}
            onSecurity={nothing}
            onRemoveData={nothing}
            onSignOut={nothing}
            onOpenPalette={nothing}
          />
          <PanelShell>
            <Show
              when={where === "Budget"}
              fallback={<ChecklistView weddingId={WEDDING} canEdit />}
            >
              <BudgetView weddingId={WEDDING} canEdit canManage />
            </Show>
          </PanelShell>
        </div>
      </div>
    ));
    await screen.findByRole("button", { name: where === "Budget" ? "Add item" : "Add task" });
    await settle();
    document.body.style.paddingBottom = "2000px";
  }

  it.each(PAGES)("is shown below the bar, on %s at %ipx", async (where, width) => {
    await underTheBar(where, width);
    const budget = where === "Budget";
    const press = budget ? await fillItem("Marquee") : await fillTask("Choose the rings", 10);
    const above = line(budget ? "chapel" : "cake");
    const foot = above.getBoundingClientRect().bottom;
    const down = Math.floor(foot) - 12;
    window.scrollBy({ top: down, behavior: "instant" });
    expect(above.getBoundingClientRect().bottom).toBeCloseTo(foot - down, 1);
    press.click();
    const name = budget ? "Marquee" : "Choose the rings";
    const li = await firstFrameOf(name);
    await settle();
    const bar = document.querySelector("header")!.getBoundingClientRect();
    expect(bar.top, "the bar has stuck").toBe(0);
    expect(li.getBoundingClientRect().top).toBeGreaterThanOrEqual(bar.bottom);
    const words = named(name)!.getBoundingClientRect();
    expect(li.contains(document.elementFromPoint(words.x + 4, words.y + words.height / 2))).toBe(
      true,
    );
  });
});

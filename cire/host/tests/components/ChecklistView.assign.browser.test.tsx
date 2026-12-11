import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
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

import ChecklistView from "../../src/components/ChecklistView";
import { __resetHostsCache, ensureHostsLoaded, type HostSeat } from "../../src/lib/hosts-store";
import {
  __resetTasksCache,
  readTaskList,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";

const row = (over: Partial<TaskRow>): TaskRow => ({
  id: "tsk_1",
  weddingId: "wed_1",
  title: "Book venue",
  notes: null,
  timeframeBucket: "day_of",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  ...over,
});

const photo = (name: string) => `https://photos.example/${name}.png`;
const seat = (key: string, role: HostSeat["role"], more: Partial<HostSeat> = {}): HostSeat => ({
  hostId: `whost_${key}`,
  osnProfileId: `usr_${key}`,
  handle: key,
  role,
  ...more,
});

const ME = seat("ana", "owner", { displayName: "Ana Okafor", avatarUrl: photo("ana") });
const SEATS: HostSeat[] = [
  ME,
  seat("ben", "owner", { displayName: "Ben Okafor", avatarUrl: photo("ben") }),
  seat("maximiliana", "helper", { displayName: "Maximiliana Featherstonehaugh-Okonkwo" }),
  seat("jo", "editor"),
  seat("priya", "viewer", { displayName: "Priya Raman", avatarUrl: photo("priya") }),
  seat("tom", "helper", { displayName: "Tom Ellis" }),
  seat("lea", "viewer", { displayName: "Léa Martin", avatarUrl: photo("lea") }),
  seat("sam", "editor", { displayName: "Sam Lee" }),
];
const FOUR = SEATS.slice(0, 4);
const id = (key: string) => `whost_${key}`;
const CROWD = ["uma", "vic", "wes", "xia", "yan", "zoe", "abe"].map((key) => seat(key, "viewer"));

const TASKS = [
  row({ id: "a", title: "Confirm the string quartet's arrival time", sortOrder: 0 }),
  row({
    id: "b",
    title: "Collect the corsages and buttonholes from the florist on the high street",
    assigneeHostIds: [id("ben")],
    dueAt: "2027-06-05",
    sortOrder: 1,
  }),
  row({
    id: "c",
    title: "Hand the rings to the best man",
    assigneeHostIds: [id("jo"), id("ana")],
    sortOrder: 2,
  }),
  row({
    id: "d",
    title: "Set up the welcome table",
    assigneeHostIds: [id("priya"), id("maximiliana"), id("ana"), id("tom"), id("lea")],
    sortOrder: 3,
  }),
  row({ id: "e", title: "Pack the emergency kit", status: "done", completedAt: 2, sortOrder: 4 }),
  row({
    id: "f",
    title: "Print the order of service",
    status: "done",
    completedAt: 2,
    assigneeHostIds: [id("sam")],
    sortOrder: 5,
  }),
];

const CROWDED = row({
  id: "g",
  title: "Greet every guest at the ceremony door",
  assigneeHostIds: [...SEATS, ...CROWD].map((s) => s.hostId),
  sortOrder: 6,
});

const VIEWPORTS = [
  { name: "390", width: 390, height: 1280 },
  { name: "1280", width: 1280, height: 800 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `__screenshots__/ChecklistView.assign.browser.test.tsx/${name}.png`;

const contains = (outer: DOMRect, inner: DOMRect) =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
const hostsAnswer = (hosts: HostSeat[]) => json({ hosts, total: hosts.length, peopleLimit: null });

function answering(seats: HostSeat[]) {
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/hosts")) return hostsAnswer(seats);
    const holder = /\/tasks\/([^/]+)\/assignees\/([^/]+)$/.exec(url);
    if (holder) {
      const task = TASKS.find((t) => t.id === holder[1])!;
      const others = task.assigneeHostIds.filter((h) => h !== holder[2]);
      return json({
        task: {
          ...task,
          assigneeHostIds: init?.method === "PUT" ? [...others, holder[2]] : others,
        },
      });
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  });
}

const seedTasks = (tasks: TaskRow[]) =>
  setCachedTasks("wed_1", readTaskList("wed_1", { tasks, viewerHostId: ME.hostId }));

const rowOf = (title: string) => screen.getByRole("checkbox", { name: title }).closest("li")!;

async function photosSettled() {
  await Promise.all(
    [...document.querySelectorAll("img")].map((img) =>
      img.complete
        ? undefined
        : new Promise((done) => {
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
          }),
    ),
  );
  await waitFor(() =>
    expect([...document.querySelectorAll("img")].every((img) => img.complete)).toBe(true),
  );
}

async function openPopover(title: string) {
  fireEvent.click(screen.getByRole("button", { name: `Assign people to ${title}` }));
  const dialog = await screen.findByRole("dialog", { name: "Assign people" });
  const listbox = within(dialog).getByRole("listbox", { name: "People" });
  await waitFor(() => expect(within(listbox).queryAllByRole("option").length).toBeGreaterThan(0));
  await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
  await photosSettled();
  return { dialog, listbox };
}

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function alphaOf(colour: string): number {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data[3]! / 255;
}

function backdropOf(element: Element): string {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (alphaOf(bg) > 0) layers.push(bg);
  }
  return composite(layers.toReversed());
}

const topAt = (x: number, y: number) => document.elementFromPoint(x, y);

function textBox(el: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

const CLEAR_OF_THE_PLUS = 2;

function paintedBox(el: Element): { left: number; right: number } {
  const box = el.getBoundingClientRect();
  const spreads = getComputedStyle(el)
    .boxShadow.split(/,(?![^(]*\))/)
    .filter((shadow) => !shadow.includes("inset"))
    .map((shadow) => [...shadow.matchAll(/(-?[\d.]+)px/g)].map((m) => Number(m[1])))
    .map((lengths) => lengths[3] ?? 0);
  const spread = Math.max(0, ...spreads);
  return { left: box.left - spread, right: box.right + spread };
}

function expectCountWhole(count: Element, role: "editor" | "viewer"): DOMRect {
  const figures = textBox(count);
  expect(
    contains(count.getBoundingClientRect(), figures),
    `"${count.textContent}" inside its disc`,
  ).toBe(true);
  const layers = [...count.parentElement!.children];
  const after = layers.slice(layers.indexOf(count) + 1);
  expect(after.map((layer) => layer.hasAttribute("data-assign-plus"))).toEqual(
    role === "editor" ? [true] : [],
  );
  for (const layer of after) {
    const cover = paintedBox(layer);
    expect(
      figures.right + CLEAR_OF_THE_PLUS <= cover.left,
      `"${count.textContent}" is drawn to ${figures.right}px; the + covers from ${cover.left}px`,
    ).toBe(true);
  }
  return figures;
}

const optionNamed = (listbox: HTMLElement, name: string) =>
  within(listbox)
    .getAllByRole("option")
    .find((o) => o.querySelector("[data-name]")?.textContent === name)!;

let touchedBy: string | undefined;

beforeEach(async ({ task }) => {
  if (touchedBy !== undefined && touchedBy !== task.id) {
    throw new Error(
      `"${task.name}" runs after touch emulation was turned on; move it above "the popover's pace follows the input"`,
    );
  }
  __resetTasksCache();
  __resetHostsCache();
  authFetch.mockReset();
  answering(SEATS);
  await commands.servePhotos();
});

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("the holders on each row, painted", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const role of ["editor", "viewer"] as const) {
        it(`keeps every row's stack inside it — ${viewport.name}px, ${theme}, as ${role === "editor" ? "an editor" : "a viewer"}`, async () => {
          await page.viewport(viewport.width, viewport.height);
          document.documentElement.dataset.theme = theme;
          answering([...SEATS, ...CROWD]);
          seedTasks([...TASKS, CROWDED]);
          render(() => (
            <div style={{ padding: "16px" }}>
              <ChecklistView weddingId="wed_1" canEdit={role === "editor"} />
            </div>
          ));
          const list = await screen.findByTestId("tasks-day_of");
          await waitFor(() =>
            expect(
              within(rowOf("Set up the welcome table")).getByText(/^Held by /),
            ).toHaveTextContent(
              "Held by Ana Okafor, Priya Raman, Maximiliana Featherstonehaugh-Okonkwo, Tom Ellis and Léa Martin",
            ),
          );
          await photosSettled();

          for (const li of list.querySelectorAll("li")) {
            const box = li.getBoundingClientRect();
            for (const part of li.querySelectorAll(
              "button, input, [data-holder], [data-more], [role=img]",
            )) {
              expect(
                contains(box, part.getBoundingClientRect()),
                `${part.getAttribute("aria-label") ?? part.getAttribute("data-holder") ?? part.textContent} inside its row`,
              ).toBe(true);
            }
          }
          const welcome = rowOf("Set up the welcome table");
          expect(
            [...welcome.querySelectorAll("[data-holder]")].map((f) =>
              f.getAttribute("data-holder"),
            ),
          ).toEqual([id("ana"), id("priya"), id("maximiliana")]);
          expect(welcome.querySelector("[data-more]")?.textContent).toBe("+2");
          const faces = [...welcome.querySelectorAll("[data-holder]")].map((f) =>
            f.getBoundingClientRect(),
          );
          expect(faces[1]!.left).toBeLessThan(faces[0]!.right);
          const middle = (box: DOMRect) => box.top + box.height / 2;
          expect(topAt(faces[1]!.left + 2, middle(faces[1]!))?.closest("[data-holder]")).toBe(
            welcome.querySelector(`[data-holder="${id("priya")}"]`),
          );
          const plus = welcome.querySelector("[data-assign-plus]")?.getBoundingClientRect();
          const more = welcome.querySelector("[data-more]")!.getBoundingClientRect();
          const plusAt =
            plus === undefined
              ? "none"
              : plus.left < more.right && plus.left > more.left
                ? "over the count"
                : "elsewhere";
          expect(plusAt).toBe(role === "editor" ? "over the count" : "none");
          expect(more.left).toBeLessThan(faces[2]!.right);
          expect(topAt(more.left + 2, middle(more))?.closest("[data-more]")).not.toBeNull();
          const plusPaint =
            plus === undefined
              ? "none"
              : topAt(plus.left + 2, middle(plus))?.closest("[data-assign-plus]")
                ? "on top"
                : "under";
          expect(plusPaint).toBe(role === "editor" ? "on top" : "none");
          const figures = expectCountWhole(welcome.querySelector("[data-more]")!, role);
          const crowded = rowOf(CROWDED.title);
          expect(crowded.querySelector("[data-more]")?.textContent).toBe("+12");
          expectCountWhole(crowded.querySelector("[data-more]")!, role);
          const shape = {
            disc: Math.abs(more.width - more.height) < 0.5,
            centred: Math.abs(figures.left - more.left - (more.right - figures.right)) < 0.5,
          };
          expect(shape).toEqual({ disc: role === "viewer", centred: role === "viewer" });
          expect(within(list).queryAllByRole("button", { name: /^Assign people/ })).toHaveLength(
            role === "editor" ? TASKS.length + 1 : 0,
          );
          expect(
            within(rowOf("Confirm the string quartet's arrival time")).queryAllByRole("img", {
              name: "Nobody assigned yet",
            }),
          ).toHaveLength(role === "editor" ? 0 : 1);
          expect(within(rowOf("Pack the emergency kit")).queryAllByRole("img")).toHaveLength(0);
          const blank = welcome.querySelector<SVGElement>(
            `[data-holder="${id("maximiliana")}"] [data-blank-avatar]`,
          );
          expect(blank).not.toBeNull();
          const blankStyle = getComputedStyle(blank!);
          expect(alphaOf(blankStyle.backgroundColor)).toBe(1);
          expect(blankStyle.backgroundImage.startsWith("linear-gradient(")).toBe(true);
          const photoFace = welcome.querySelector<HTMLImageElement>(
            `[data-holder="${id("ana")}"] img`,
          )!;
          expect(photoFace.naturalWidth).toBeGreaterThan(0);

          await page.screenshot({ path: shot(`rows-${role}-${viewport.name}-${theme}`) });
        });
      }
    }
  }
});

describe("the assign popover, painted", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`shows four people whole, two of them ticked — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        answering(FOUR);
        seedTasks(TASKS);
        render(() => (
          <div style={{ padding: "16px" }}>
            <ChecklistView weddingId="wed_1" canEdit={true} />
          </div>
        ));
        await screen.findByTestId("tasks-day_of");
        const { dialog, listbox } = await openPopover("Hand the rings to the best man");

        expect(within(dialog).queryByRole("combobox")).toBeNull();
        const options = within(listbox).getAllByRole("option");
        expect(options).toHaveLength(4);
        expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual([
          "true",
          "false",
          "false",
          "true",
        ]);
        expect(listbox.scrollHeight).toBeLessThanOrEqual(listbox.clientHeight + 1);
        const panel = dialog.getBoundingClientRect();
        expect(panel.left).toBeGreaterThanOrEqual(0);
        expect(panel.right).toBeLessThanOrEqual(viewport.width);
        expect(panel.bottom).toBeLessThanOrEqual(viewport.height);
        for (const o of options) expect(contains(panel, o.getBoundingClientRect())).toBe(true);
        await page.screenshot({ path: shot(`popover-4-${viewport.name}-${theme}`) });
      });

      it(`opens eight people on a search, about four at a time — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        seedTasks(TASKS);
        render(() => (
          <div style={{ padding: "16px" }}>
            <ChecklistView weddingId="wed_1" canEdit={true} />
          </div>
        ));
        await screen.findByTestId("tasks-day_of");
        const { dialog, listbox } = await openPopover("Set up the welcome table");

        const search = within(dialog).getByRole("combobox", { name: "Search people" });
        expect(document.activeElement).toBe(dialog);
        const options = within(listbox).getAllByRole("option");
        expect(options).toHaveLength(8);
        expect(options.filter((o) => o.getAttribute("aria-selected") === "true")).toHaveLength(5);
        const rowHeight = options[0]!.getBoundingClientRect().height;
        const shown = listbox.clientHeight / rowHeight;
        expect(shown).toBeGreaterThan(4);
        expect(shown).toBeLessThan(5);
        expect(listbox.scrollHeight).toBeGreaterThan(listbox.clientHeight);
        const panel = dialog.getBoundingClientRect();
        expect(panel.left).toBeGreaterThanOrEqual(0);
        expect(panel.right).toBeLessThanOrEqual(viewport.width);
        expect(panel.bottom).toBeLessThanOrEqual(viewport.height);
        expect(contains(panel, search.getBoundingClientRect())).toBe(true);
        await page.screenshot({ path: shot(`popover-8-${viewport.name}-${theme}`) });
      });
    }
  }
});

describe("opening the popover on a scrolled phone", () => {
  const scrolledPhone = () => {
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
        <div style={{ height: "844px" }} />
      </div>
    ));
  };

  const onScreen = (dialog: HTMLElement) => {
    const panel = dialog.getBoundingClientRect();
    expect(panel.left).toBeGreaterThanOrEqual(0);
    expect(panel.right).toBeLessThanOrEqual(390);
    expect(panel.top).toBeGreaterThanOrEqual(0);
    expect(panel.bottom).toBeLessThanOrEqual(844);
  };

  it.each([
    ["four people", FOUR, "Hand the rings to the best man"],
    ["eight people", SEATS, "Set up the welcome table"],
  ])(
    "leaves the page where it was, with the people read before it opens — %s",
    async (_, seats, title) => {
      await page.viewport(390, 844);
      answering(seats);
      seedTasks(TASKS);
      scrolledPhone();
      await waitFor(() =>
        expect(within(rowOf(title)).getByText(/^Held by /).textContent).not.toMatch(/^Held by \d/),
      );
      rowOf(title).scrollIntoView({ block: "center" });
      const scrolled = window.scrollY;
      expect(scrolled).toBeGreaterThan(0);

      const { dialog } = await openPopover(title);
      expect(window.scrollY).toBe(scrolled);
      onScreen(dialog);
    },
  );

  it.each([
    ["four people", FOUR, "Hand the rings to the best man"],
    ["eight people", SEATS, "Set up the welcome table"],
  ] as const)(
    "leaves the page where it was, with the people arriving after it opened — %s",
    async (_, seats, title) => {
      await page.viewport(390, 844);
      const held: (() => void)[] = [];
      authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/hosts")) {
          return new Promise<Response>((resolve) => held.push(() => resolve(hostsAnswer(seats))));
        }
        throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
      });
      seedTasks(TASKS);
      scrolledPhone();
      await screen.findByTestId("tasks-day_of");
      rowOf(title).scrollIntoView({ block: "center" });
      const scrolled = window.scrollY;
      expect(scrolled).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole("button", { name: `Assign people to ${title}` }));
      const dialog = await screen.findByRole("dialog", { name: "Assign people" });
      await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
      expect(within(dialog).queryAllByRole("option")).toHaveLength(0);
      expect(window.scrollY).toBe(scrolled);

      for (const answer of held) answer();
      await waitFor(() => expect(within(dialog).getAllByRole("option")).toHaveLength(seats.length));
      await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
      await photosSettled();
      expect(document.activeElement).toBe(dialog);
      expect(window.scrollY).toBe(scrolled);
      onScreen(dialog);
    },
  );
});

describe("the search threshold, measured", () => {
  it("shows five people whole with no search, and six under a search that scrolls", async () => {
    await page.viewport(1280, 800);
    answering(SEATS.slice(0, 5));
    seedTasks([row({ id: "a", title: "Book venue" })]);
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    let { dialog, listbox } = await openPopover("Book venue");
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    expect(within(listbox).getAllByRole("option")).toHaveLength(5);
    expect(listbox.scrollHeight).toBeLessThanOrEqual(listbox.clientHeight + 1);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));

    cleanup();
    __resetHostsCache();
    answering(SEATS.slice(0, 6));
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    ({ dialog, listbox } = await openPopover("Book venue"));
    expect(within(dialog).getByRole("combobox", { name: "Search people" })).toBeTruthy();
    expect(within(listbox).getAllByRole("option")).toHaveLength(6);
    expect(listbox.scrollHeight).toBeGreaterThan(listbox.clientHeight);
  });
});

describe("the popover's motion", () => {
  it("grows from the trigger on the portal's ease-out, and simply appears for a reader who asked for no motion", async () => {
    await page.viewport(1280, 800);
    answering(FOUR);
    seedTasks([row({ id: "a", title: "Book venue" })]);
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    fireEvent.click(screen.getByRole("button", { name: "Assign people to Book venue" }));
    let dialog = await screen.findByRole("dialog", { name: "Assign people" });
    const style = getComputedStyle(dialog);
    expect(style.transitionProperty).toBe("transform, opacity, border-radius");
    expect(style.transitionTimingFunction.startsWith("cubic-bezier(0.23, 1, 0.32, 1)")).toBe(true);
    await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
    const [x, y] = style.transformOrigin.split(" ").map(Number.parseFloat);
    const box = dialog.getBoundingClientRect();
    const trigger = screen
      .getByRole("button", { name: "Assign people to Book venue" })
      .getBoundingClientRect();
    expect(x).toBeCloseTo(box.width, 0);
    expect(Math.abs(box.left + x - trigger.right)).toBeLessThan(1);
    expect(y).toBeCloseTo(box.top >= trigger.bottom ? 0 : box.height, 0);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));

    await commands.emulateMedia({ reducedMotion: "reduce" });
    fireEvent.click(screen.getByRole("button", { name: "Assign people to Book venue" }));
    dialog = await screen.findByRole("dialog", { name: "Assign people" });
    expect(dialog.getAnimations()).toEqual([]);
    const body = dialog.querySelector(".droplet-popover-body")!;
    expect(Number.parseFloat(getComputedStyle(body).animationDuration)).toBeLessThan(0.001);
    expect(
      getComputedStyle(body)
        .animationDelay.split(", ")
        .every((d) => d === "0s"),
    ).toBe(true);
  });
});

describe("the popover from the keyboard, in Chrome", () => {
  it("keeps the focus on the list through writes that are out, and stores every toggle", async () => {
    await page.viewport(1280, 800);
    seedTasks([row({ id: "a", title: "Book venue" })]);
    answering(FOUR);
    const releases: (() => void)[] = [];
    const sent: string[] = [];
    const stored: string[] = [];
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/hosts")) return hostsAnswer(FOUR);
      const hostId = url.split("/").pop()!;
      sent.push(`${init?.method} ${hostId}`);
      stored.push(hostId);
      const answer = json({
        task: row({ id: "a", title: "Book venue", assigneeHostIds: [...stored] }),
      });
      return new Promise<Response>((resolve) => releases.push(() => resolve(answer)));
    });
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    const { listbox } = await openPopover("Book venue");
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(listbox);
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");
    await waitFor(() => expect(sent).toEqual([`PUT ${id("ben")}`]));
    expect(listbox.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(listbox);
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(sent).toEqual([`PUT ${id("ben")}`, `PUT ${id("maximiliana")}`]));
    expect(document.activeElement).toBe(listbox);

    for (const release of releases) release();
    await waitFor(() => expect(listbox.hasAttribute("aria-busy")).toBe(false));
    expect(document.activeElement).toBe(listbox);
    expect(optionNamed(listbox, "Ben Okafor").getAttribute("aria-selected")).toBe("true");
    expect(
      optionNamed(listbox, "Maximiliana Featherstonehaugh-Okonkwo").getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      [...rowOf("Book venue").querySelectorAll("[data-holder]")].map((f) =>
        f.getAttribute("data-holder"),
      ),
    ).toEqual([id("ben"), id("maximiliana")]);
    await page.screenshot({ path: shot("popover-keyboard") });
  });
});

describe("the popover's list, in Chrome", () => {
  it("paints the highlight and the ticks, follows the highlight down and back up, keeps the focus in the search, and hands it back on Tab", async () => {
    await page.viewport(1280, 800);
    seedTasks(TASKS);
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    const trigger = await screen.findByRole("button", {
      name: "Assign people to Set up the welcome table",
    });
    const { dialog, listbox } = await openPopover("Set up the welcome table");
    const search = within(dialog).getByRole("combobox", { name: "Search people" });
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(search);
    const options = within(listbox).getAllByRole("option");
    const paint = (el: Element) => getComputedStyle(el).backgroundColor;

    const clear = "rgba(0, 0, 0, 0)";
    expect(paint(options[0]!)).not.toBe(clear);
    expect(paint(options[1]!)).toBe(clear);
    const circle = (state: string) =>
      options
        .find((o) => o.getAttribute("aria-selected") === state)!
        .querySelector("[data-toggle]")!;
    expect(paint(circle("true"))).not.toBe(clear);
    expect(paint(circle("false"))).toBe(clear);
    expect(getComputedStyle(circle("false")).borderTopColor).not.toBe(
      getComputedStyle(circle("false")).color,
    );

    const listBottom = () => listbox.getBoundingClientRect().bottom;
    const cut = options.findIndex((o) => o.getBoundingClientRect().bottom > listBottom() + 1);
    expect(cut).toBeGreaterThan(0);
    await userEvent.keyboard("{ArrowDown}".repeat(cut));
    await waitFor(() => expect(listbox.scrollTop).toBeGreaterThan(0));
    expect(
      Math.abs(options[cut]!.getBoundingClientRect().bottom - listBottom()),
    ).toBeLessThanOrEqual(1);

    await userEvent.keyboard("{End}");
    await waitFor(() =>
      expect(options.at(-1)!.getBoundingClientRect().bottom).toBeLessThanOrEqual(listBottom() + 1),
    );
    const atEnd = listbox.scrollTop;
    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() =>
      expect(search.getAttribute("aria-activedescendant")).toBe(options.at(-2)!.id),
    );
    expect(listbox.scrollTop).toBe(atEnd);
    await userEvent.keyboard("{Home}");
    await waitFor(() =>
      expect(options[0]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        listbox.getBoundingClientRect().top - 1,
      ),
    );

    await userEvent.click(optionNamed(listbox, "Ben Okafor"));
    expect(optionNamed(listbox, "Ben Okafor").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(search);

    await userEvent.keyboard("{Tab}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe("the highlighted person, in Chrome", () => {
  for (const theme of THEMES) {
    it(`is marked by a bar at 3:1 or more and gold ink, not by a tint alone — ${theme}`, async () => {
      await page.viewport(1280, 800);
      document.documentElement.dataset.theme = theme;
      seedTasks(TASKS);
      render(() => (
        <div style={{ padding: "16px" }}>
          <ChecklistView weddingId="wed_1" canEdit={true} />
        </div>
      ));
      const { dialog, listbox } = await openPopover("Set up the welcome table");
      const options = within(listbox).getAllByRole("option");
      const search = within(dialog).getByRole("combobox", { name: "Search people" });
      await userEvent.keyboard("{ArrowDown}");
      expect(search.getAttribute("aria-activedescendant")).toBe(options[0]!.id);

      const marks = (option: Element) => {
        const bar = getComputedStyle(option, "::before");
        const backdrop = backdropOf(option);
        const name = option.querySelector("[data-name]")!;
        return {
          bar: alphaOf(bar.backgroundColor) > 0,
          barWidth: Number.parseFloat(bar.width),
          barContrast: contrastRatio(composite([backdrop, bar.backgroundColor]), backdrop)!,
          ink: getComputedStyle(name).color,
          inkContrast: contrastRatio(
            composite([backdrop, getComputedStyle(name).color]),
            backdrop,
          )!,
        };
      };

      const lit = marks(options[0]!);
      const idle = marks(options[1]!);
      expect(lit.bar).toBe(true);
      expect(lit.barWidth).toBeGreaterThanOrEqual(2);
      expect(lit.barContrast).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      expect(idle.bar).toBe(false);
      expect(lit.ink).not.toBe(idle.ink);
      expect(lit.inkContrast).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);

      await userEvent.keyboard("{ArrowDown}");
      await waitFor(() =>
        expect(search.getAttribute("aria-activedescendant")).toBe(options[1]!.id),
      );
      expect(marks(options[0]!).bar).toBe(false);
      expect(marks(options[1]!).bar).toBe(true);
      await page.screenshot({ path: shot(`popover-highlight-${theme}`) });
    });
  }
});

describe("the popover's status line, in Chrome", () => {
  it("shows the looking and the nobody-matches lines, keeps a count for a screen reader, and takes no room beside a failure", async () => {
    await page.viewport(1280, 800);
    seedTasks([row({ id: "a", title: "Book venue" })]);
    let seats: () => Promise<Response> = async () =>
      new Response(JSON.stringify({ error: "Internal error" }), { status: 500 });
    authFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/hosts")) return seats();
      throw new Error(`unexpected ${url}`);
    });
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    const trigger = await screen.findByRole("button", { name: "Assign people to Book venue" });
    const open = async () => {
      fireEvent.click(trigger);
      const dialog = await screen.findByRole("dialog", { name: "Assign people" });
      await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
      return { dialog, status: within(dialog).getByRole("status") };
    };
    const close = async (dialog: HTMLElement) => {
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(dialog.isConnected).toBe(false));
    };
    const box = (el: Element) => el.getBoundingClientRect();

    let { dialog, status } = await open();
    await within(dialog).findByRole("alert");
    expect(status.textContent).toBe("");
    expect(box(status).height).toBe(0);
    await close(dialog);

    let release: () => void = () => {};
    seats = () => new Promise<Response>((resolve) => (release = () => resolve(hostsAnswer(SEATS))));
    ({ dialog, status } = await open());
    expect(status.textContent).toBe("Finding the people on this wedding…");
    expect(box(status).height).toBeGreaterThan(30);
    expect(getComputedStyle(status).paddingTop).toBe("12px");
    expect(["start", "left"]).toContain(getComputedStyle(status).textAlign);
    expect(contains(box(dialog), box(status))).toBe(true);

    release();
    const search = await within(dialog).findByRole("combobox", { name: "Search people" });
    await userEvent.fill(search, "okafor");
    await waitFor(() => expect(status.textContent).toBe("2 people match"));
    expect(box(status).width).toBeLessThanOrEqual(1);
    expect(box(status).height).toBeLessThanOrEqual(1);

    await userEvent.fill(search, "zz");
    await waitFor(() => expect(status.textContent).toBe("Nobody matches “zz”."));
    expect(box(status).width).toBeGreaterThan(100);
    expect(box(status).height).toBeGreaterThan(30);
    expect(getComputedStyle(status).textAlign).toBe("center");
    expect(contains(box(dialog), box(status))).toBe(true);
    await page.screenshot({ path: shot("popover-nobody-matches") });
  });
});

describe("a re-read of the seats while the popover is open, in Chrome", () => {
  it("keeps every tick, the highlighted person and their row", async () => {
    await page.viewport(1280, 800);
    await ensureHostsLoaded("wed_1", async () => FOUR);
    seedTasks([row({ id: "a", title: "Book venue", assigneeHostIds: [id("jo")] })]);
    let release: () => void = () => {};
    const newcomer = seat("newcomer", "viewer");
    authFetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(hostsAnswer([...structuredClone(FOUR), newcomer]));
        }),
    );
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    const { listbox } = await openPopover("Book venue");
    await userEvent.keyboard("{End}");
    const jo = optionNamed(listbox, "@jo");
    expect(listbox.getAttribute("aria-activedescendant")).toBe(jo.id);
    expect(jo.getAttribute("aria-selected")).toBe("true");

    release();
    await waitFor(() => expect(optionNamed(listbox, "@newcomer")).toBeTruthy());
    expect(optionNamed(listbox, "@jo")).toBe(jo);
    expect(jo.getAttribute("aria-selected")).toBe("true");
    expect(listbox.getAttribute("aria-activedescendant")).toBe(jo.id);
    await page.screenshot({ path: shot("popover-reread") });
  });
});

describe("the popover's pace follows the input", () => {
  async function openingMs() {
    answering(FOUR);
    seedTasks([row({ id: "a", title: "Book venue" })]);
    render(() => (
      <div style={{ padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    fireEvent.click(screen.getByRole("button", { name: "Assign people to Book venue" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });
    const opening = dialog.getAnimations();
    expect(opening.length, "the panel ran nothing as it opened").toBeGreaterThan(0);
    const ms = Math.max(...opening.map((a) => Number(a.effect!.getComputedTiming().duration)));
    await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    cleanup();
    return ms;
  }

  it("opens in 200ms with a mouse", async () => {
    await page.viewport(1280, 800);
    expect(matchMedia("(pointer: fine)").matches).toBe(true);
    expect(await openingMs()).toBeLessThanOrEqual(200);
  });

  it("keeps 320ms on touch", async ({ task }) => {
    await page.viewport(1280, 800);
    touchedBy = task.id;
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      expect(matchMedia("(pointer: coarse)").matches).toBe(true);
      expect(await openingMs()).toBe(320);
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});

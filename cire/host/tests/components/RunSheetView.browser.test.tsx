import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import RunSheetView from "../../src/components/RunSheetView";
import {
  __resetRunSheetCache,
  type RunSheet,
  type RunSheetEventItem,
  type RunSheetPerson,
  type RunSheetTaskItem,
} from "../../src/lib/run-sheet-store";
import { chipLook } from "../test-support/chip-look";

const SYDNEY = "Australia/Sydney";
const NOW = isoToEpochMilliseconds("2099-06-20T13:10:00+10:00");

const task = (
  over: Partial<RunSheetTaskItem> & { id: string; title: string },
): RunSheetTaskItem => ({
  kind: "task",
  notes: null,
  status: "open",
  runAt: null,
  runTimezone: null,
  eventId: null,
  runOffsetMinutes: null,
  anchored: false,
  eventRemoved: false,
  assigneeHostIds: [],
  ...over,
});
const event = (
  over: Partial<RunSheetEventItem> & { id: string; name: string },
): RunSheetEventItem => ({
  kind: "event",
  startAt: "",
  endAt: "",
  timezone: SYDNEY,
  venueName: null,
  address: null,
  runOfShow: [],
  ...over,
});
const photo = (name: string) => `https://photos.example/${name}.png`;
const person = (key: string, more: Partial<RunSheetPerson> = {}): RunSheetPerson => ({
  hostId: `whost_${key}`,
  handle: key,
  ...more,
});
const id = (key: string) => `whost_${key}`;

const PEOPLE = [
  person("ana", { displayName: "Ana Okafor", avatarUrl: photo("ana") }),
  person("ben", { displayName: "Ben Okafor", avatarUrl: photo("ben") }),
  person("priya", { displayName: "Priya Raman", avatarUrl: photo("priya") }),
  person("jo"),
  person("maximiliana", { displayName: "Maximiliana Featherstonehaugh-Okonkwo" }),
  person("tom", { displayName: "Tom Ellis" }),
  person("lea", { displayName: "Léa Martin", avatarUrl: photo("lea") }),
];

const CEREMONY = event({
  id: "evt_ceremony",
  name: "Ceremony",
  startAt: "2099-06-20T14:00:00+10:00",
  endAt: "2099-06-20T14:45:00+10:00",
  venueName: "The Boathouse",
  address: "1 Ocean Street, Palm Beach NSW 2108",
  runOfShow: [
    { time: "14:25", label: "Signing of the register" },
    { time: "14:05", label: "Processional" },
  ],
});
const RECEPTION = event({
  id: "evt_reception",
  name: "Reception",
  startAt: "2099-06-20T17:30:00+10:00",
  endAt: "2099-06-21T00:30:00+10:00",
  venueName: "The Boathouse",
  address: "1 Ocean Street, Palm Beach NSW 2108",
  runOfShow: [
    { time: "17:30", label: "Guests seated" },
    {
      time: "18:15",
      label: "Entrée, then the speeches from both families and a toast to the couple's parents",
    },
    { time: "00:15", label: "Last bus to the city" },
    { time: "22:45", label: "Sparklers send-off" },
  ],
});
const GREET = task({
  id: "greet",
  title: "Greet the celebrant and walk them down to the arbour",
  runAt: "2099-06-20T13:30:00+10:00",
  runTimezone: SYDNEY,
  eventId: CEREMONY.id,
  runOffsetMinutes: -30,
  anchored: true,
  assigneeHostIds: [id("ben"), id("tom")],
});
const DANCE = task({
  id: "dance",
  title: "Cue the first dance",
  notes: "Song: “At Last” — the DJ has it queued.\nDim the lights first.",
  runAt: "2099-06-20T21:00:00+10:00",
  runTimezone: SYDNEY,
  eventId: RECEPTION.id,
  runOffsetMinutes: 210,
  anchored: true,
  assigneeHostIds: [id("ben"), id("priya"), id("ana"), id("tom"), id("lea")],
});

const OWNER: RunSheet = {
  scope: "full",
  viewerHostId: id("ana"),
  items: [
    task({
      id: "hair",
      title: "Hair and makeup for the bridal party",
      status: "done",
      runAt: "2099-06-20T09:00:00+10:00",
      runTimezone: SYDNEY,
      assigneeHostIds: [id("priya"), id("ana")],
    }),
    GREET,
    CEREMONY,
    task({
      id: "rings",
      title: "Hand the rings to the best man",
      runAt: "2099-06-20T14:00:00+10:00",
      runTimezone: SYDNEY,
      eventId: CEREMONY.id,
      runOffsetMinutes: 0,
      anchored: true,
      assigneeHostIds: [id("jo"), id("ana")],
    }),
    task({
      id: "cake",
      title: "Set up the cake table",
      runAt: "2099-06-20T15:00:00+10:00",
      runTimezone: SYDNEY,
      eventRemoved: true,
      assigneeHostIds: [id("maximiliana")],
    }),
    RECEPTION,
    DANCE,
    event({
      id: "evt_brunch",
      name: "Recovery brunch",
      startAt: "2099-06-21T11:00:00+10:00",
      endAt: "2099-06-21T13:00:00+10:00",
      venueName: "Ruby's Café",
    }),
    task({
      id: "nani",
      title: "Video call with Nani",
      runAt: "2099-06-21T10:00:00+05:30",
      runTimezone: "Asia/Kolkata",
      assigneeHostIds: [id("ana")],
    }),
    task({ id: "kit", title: "Bring the emergency kit" }),
    task({
      id: "guestbook",
      title: "Pack the guest book and pens",
      status: "done",
      assigneeHostIds: [id("lea")],
    }),
  ],
  people: PEOPLE,
};

const HELPER: RunSheet = {
  scope: "own",
  viewerHostId: id("tom"),
  items: [
    GREET,
    CEREMONY,
    RECEPTION,
    DANCE,
    task({
      id: "chairs",
      title: "Return the hire chairs",
      status: "done",
      assigneeHostIds: [id("tom")],
    }),
  ],
  people: PEOPLE.filter((p) =>
    [id("ben"), id("tom"), id("ana"), id("priya"), id("lea")].includes(p.hostId),
  ),
};

const VIEWPORTS = [
  { name: "390", width: 390, height: 1600 },
  { name: "1280", width: 1280, height: 1320 },
] as const;
const THEMES = ["light", "dark"] as const;

const ARTIFACTS = "../../.vitest/attachments/run-sheet-screen";
const shot = (name: string) => `__screenshots__/RunSheetView.browser.test.tsx/${name}.png`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const rowOf = (itemId: string) =>
  document.querySelector<HTMLElement>(`[data-run-sheet-item="${itemId}"]`)!;

const FLAG_LOOK = {
  you: { word: "You", look: { tone: "accent", variant: "filled", treatment: "tag" } },
  soon: { word: "Coming up", look: { tone: "pending", variant: "filled", treatment: "tag" } },
  done: { word: "Done", look: { tone: "neutral", variant: "outline", treatment: "tag" } },
  removed: {
    word: "Event removed",
    look: { tone: "pending", variant: "outline", treatment: "tag" },
  },
} as const;

const flagged = (row: string, flag: keyof typeof FLAG_LOOK) => ({
  row,
  flag,
  ...FLAG_LOOK[flag],
});

const contains = (outer: DOMRect, inner: DOMRect) =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;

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
  const ground = getComputedStyle(document.documentElement).getPropertyValue("--bg");
  return composite([ground, ...layers.toReversed()]);
}

function ratioOn(element: Element, colour: string): number {
  const backdrop = backdropOf(element);
  return contrastRatio(composite([backdrop, colour]), backdrop)!;
}

function wordsIn(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("*")].filter((el) => {
    const own = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "",
    );
    const box = el.getBoundingClientRect();
    return own && box.width > 1 && box.height > 1;
  });
}

async function photosSettled() {
  await waitFor(() =>
    expect([...document.querySelectorAll("img")].every((img) => img.complete)).toBe(true),
  );
}

interface Reader {
  canEdit: boolean;
  callerRole: "owner" | "viewer" | "helper";
}

async function show(sheet: RunSheet, props: Reader) {
  authFetch.mockImplementation((url: string) => {
    if (url.endsWith("/run-sheet")) return Promise.resolve(json(sheet));
    if (url.endsWith("/run-sheet.csv")) return new Promise(() => {});
    throw new Error(`unexpected ${url}`);
  });
  render(() => (
    <div style={{ padding: "16px" }}>
      <RunSheetView
        weddingId="wed_1"
        weddingName="Sam & Alex"
        weddingSlug="sam-and-alex"
        tier="gold"
        callerRole={props.callerRole}
        canEdit={props.canEdit}
        onOpenChecklist={props.canEdit ? () => {} : undefined}
      />
    </div>
  ));
  await waitFor(() =>
    expect(document.querySelectorAll("[data-run-sheet-item]").length).toBe(sheet.items.length),
  );
  await photosSettled();
  await document.fonts.ready;
}

function expectLaidOut(width: number) {
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  expect(
    document.querySelectorAll("[data-run-sheet] [data-flag]").length,
    "flags on the sheet",
  ).toBeGreaterThan(0);
  const wide = width >= 1000;
  for (const ol of document.querySelectorAll<HTMLElement>("ol.run-sheet-day")) {
    const box = ol.getBoundingClientRect();
    const thread = getComputedStyle(ol, "::before");
    const threadX = box.left + parseFloat(thread.insetInlineStart) + parseFloat(thread.width) / 2;
    for (const li of ol.querySelectorAll<HTMLElement>(":scope > li")) {
      const row = li.getBoundingClientRect();
      const what = li.dataset.runSheetItem;
      expect(contains(box, row), `${what} inside its day`).toBe(true);
      for (const part of li.querySelectorAll(
        "time, p, [data-flag], [data-holder], [data-more], [role=img]",
      )) {
        expect(
          contains(row, part.getBoundingClientRect()),
          `${what}: "${part.textContent}" inside its row`,
        ).toBe(true);
      }
      const mark = li.querySelector(".run-sheet-mark")!.getBoundingClientRect();
      expect(
        Math.abs(mark.left + mark.width / 2 - threadX),
        `${what}'s marker on the thread`,
      ).toBeLessThan(1);
      const title = li.querySelector("p")!;
      const lineHeight = parseFloat(getComputedStyle(title).lineHeight);
      const firstLine = title.getBoundingClientRect().top + lineHeight / 2;
      expect(
        Math.abs(mark.top + mark.height / 2 - firstLine),
        `${what}'s marker on its first line`,
      ).toBeLessThan(1.5);
      const timeEnd = li.querySelector("time")?.getBoundingClientRect().right ?? row.left;
      for (const item of li.querySelectorAll<HTMLElement>("[data-run-of-show-item]")) {
        const line = item.getBoundingClientRect();
        expect(contains(row, line), `${what}: "${item.textContent}" inside its band`).toBe(true);
        expect(line.left, `${what}: "${item.textContent}" past the thread`).toBeGreaterThan(
          threadX,
        );
      }
      expect(timeEnd, `${what}'s time before the thread`).toBeLessThan(threadX);
      expect(title.getBoundingClientRect().left).toBeGreaterThan(threadX);
      const holders = li.querySelector<HTMLElement>(".run-sheet-holders");
      const at = holders?.getBoundingClientRect();
      const words = title.getBoundingClientRect();
      const placed =
        li.dataset.kind === "event"
          ? holders === null
          : at !== undefined && (wide ? at.left >= words.right : at.top >= words.bottom);
      expect(placed, `${what}'s holders ${wide ? "beside" : "under"} its words`).toBe(true);
    }
  }
}

const READERS = [
  { reader: "owner", sheet: OWNER, canEdit: true, callerRole: "owner", lead: /^Change times/ },
  { reader: "helper", sheet: HELPER, canEdit: false, callerRole: "helper", lead: /^Your tasks/ },
  { reader: "viewer", sheet: OWNER, canEdit: false, callerRole: "viewer", lead: null },
] as const;

function takeAway(lead: RegExp | null) {
  const print = screen.getByRole("button", { name: "Print" }).getBoundingClientRect();
  const file = screen.getByRole("button", { name: /run sheet/ }).getBoundingClientRect();
  const view = document.querySelector<HTMLElement>("[data-run-sheet]")!.getBoundingClientRect();
  const first = lead && screen.getByText(lead).getBoundingClientRect();
  expect(print.left).toBeGreaterThanOrEqual(view.left - 0.5);
  expect(file.right).toBeLessThanOrEqual(view.right + 0.5);
  expect(file.top).toBeCloseTo(print.top, 0);
  expect(file.left - print.right).toBeCloseTo(8, 0);
  return {
    atStart: Math.abs(print.left - view.left) < 1,
    atEnd: Math.abs(file.right - view.right) < 1,
    under: first !== null && print.top >= first.bottom,
  };
}

function expectReadable() {
  const sheet = document.querySelector("[data-run-sheet]")!;
  for (const el of wordsIn(sheet)) {
    const measured = ratioOn(el, getComputedStyle(el).color);
    expect(
      measured,
      `"${el.textContent}" reads at ${measured.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  }
  for (const li of document.querySelectorAll<HTMLElement>("[data-own]")) {
    const bar = getComputedStyle(li, "::before");
    expect(parseFloat(bar.width)).toBeGreaterThanOrEqual(2);
    const measured = ratioOn(li, bar.backgroundColor);
    expect(measured, `the reader's bar at ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
      WCAG_UI_MIN,
    );
  }
}

beforeEach(async () => {
  __resetRunSheetCache();
  authFetch.mockReset();
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW);
  await commands.servePhotos();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete document.documentElement.dataset.theme;
});

describe("the run sheet, painted", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`lays out an owner's whole day — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        await show(OWNER, { canEdit: true, callerRole: "owner" });

        expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
          "Saturday 20 June",
          "Sunday 21 June",
          "Any time on the day",
        ]);
        expect(screen.getByText("Times in AEST")).toBeTruthy();
        expect(screen.getByText("Each time on its own clock")).toBeTruthy();
        expect(within(rowOf("nani")).getByText("GMT+5:30")).toBeTruthy();
        expect(within(rowOf("hair")).queryByText("AEST")).toBeNull();
        expect(rowOf("greet").hasAttribute("data-coming-up")).toBe(true);
        expect(within(rowOf("greet")).getByText("Coming up")).toBeTruthy();
        expect(within(rowOf("rings")).getByText("You")).toBeTruthy();
        expect(within(rowOf("cake")).getByText("Event removed")).toBeTruthy();
        expect(
          [...document.querySelectorAll<HTMLElement>("[data-run-sheet] [data-flag]")].map(
            (flag) => ({
              row: flag.closest<HTMLElement>("[data-run-sheet-item]")!.dataset.runSheetItem,
              flag: flag.dataset.flag,
              word: flag.textContent,
              look: chipLook(flag),
            }),
          ),
        ).toEqual([
          flagged("hair", "you"),
          flagged("hair", "done"),
          flagged("greet", "soon"),
          flagged("rings", "you"),
          flagged("cake", "removed"),
          flagged("dance", "you"),
          flagged("nani", "you"),
          flagged("guestbook", "done"),
        ]);
        expect(
          getComputedStyle(within(rowOf("hair")).getByText("Hair and makeup for the bridal party"))
            .textDecorationLine,
        ).toBe("line-through");
        expect(rowOf("rings").textContent).toContain("At the start of Ceremony");
        expect(rowOf("dance").textContent).toContain("3 hr 30 min after Reception");
        expect(rowOf("evt_reception").textContent).toMatch(/to 12:30\sam Sun/);
        const runOfShow = within(rowOf("evt_reception")).getByRole("list", {
          name: "Run of show for Reception",
        });
        expect(
          [...runOfShow.querySelectorAll("[data-run-of-show-item]")].map((li) =>
            (li.textContent ?? "").replace(/\s+/g, " ").trim(),
          ),
        ).toEqual([
          "5:30 pm Guests seated",
          "6:15 pm Entrée, then the speeches from both families and a toast to the couple's parents",
          "10:45 pm Sparklers send-off",
          "12:15 am Last bus to the city (after midnight)",
        ]);
        const tracks = getComputedStyle(rowOf("dance")).gridTemplateColumns.split(" ").length;
        expect(tracks).toBe(viewport.width >= 1000 ? 3 : 2);

        expectLaidOut(viewport.width);
        expectReadable();
        await page.screenshot({ path: shot(`owner-${viewport.name}-${theme}`) });
      });

      it(`lays out an own-scope helper's day — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        await show(HELPER, { canEdit: false, callerRole: "helper" });

        expect(screen.getByText("Your tasks for the day")).toBeTruthy();
        expect(screen.queryByRole("button", { name: /checklist/i })).toBeNull();
        expect(
          [...document.querySelectorAll("[data-own]")].map(
            (li) => (li as HTMLElement).dataset.runSheetItem,
          ),
        ).toEqual(["greet", "dance", "chairs"]);
        expect(rowOf("greet").textContent).toContain("Held by Tom Ellis and Ben Okafor");

        expectLaidOut(viewport.width);
        expectReadable();
        await page.screenshot({ path: shot(`helper-${viewport.name}-${theme}`) });
      });

      it(`tells a helper below Gold, plainly, and asks for nothing — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        render(() => (
          <div style={{ padding: "16px" }}>
            <RunSheetView
              weddingId="wed_1"
              weddingName="Sam & Alex"
              weddingSlug="sam-and-alex"
              tier="ivory"
              callerRole="helper"
              canEdit={false}
            />
          </div>
        ));
        const words = screen.getByText("The run sheet isn't available for this wedding.");
        expect(authFetch).not.toHaveBeenCalled();
        const measured = ratioOn(words, getComputedStyle(words).color);
        expect(measured).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
        await page.screenshot({ path: shot(`below-gold-${viewport.name}-${theme}`) });
      });
    }
  }

  it.each(READERS)(
    "ends the row above an $reader's day with Print and the download, on a line of their own on a phone",
    async ({ reader, sheet, lead, ...props }) => {
      const picture = (width: number) =>
        page
          .elementLocator(document.querySelector("[data-run-sheet] > div")!)
          .screenshot({ path: `${ARTIFACTS}/row-${reader}-${width}.png` });
      await page.viewport(390, 900);
      await show(sheet, props);
      expect(takeAway(lead)).toEqual({ atStart: true, atEnd: false, under: lead !== null });
      await picture(390);

      await page.viewport(1280, 900);
      expect(takeAway(lead)).toEqual({ atStart: false, atEnd: true, under: false });
      await picture(1280);

      fireEvent.click(screen.getByRole("button", { name: "Download run sheet CSV" }));
      await screen.findByRole("button", { name: "Exporting run sheet…" });
      const sheetBox = document.querySelector<HTMLElement>("[data-run-sheet]")!;
      for (const view of [358, 480, 511, 512, 560, 1248]) {
        sheetBox.style.width = `${view}px`;
        const { atStart, atEnd } = takeAway(lead);
        const alone = lead === null;
        expect({
          view,
          placed: view < 512 ? atStart || atEnd : atEnd,
          aloneAtStart: alone && atStart,
        }).toEqual({ view, placed: true, aloneAtStart: alone && view < 512 });
      }
    },
  );
});

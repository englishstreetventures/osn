import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import FloorView from "../../../src/components/seating/FloorView";
import SeatingView from "../../../src/components/SeatingView";
import { __resetEventsCache, setCachedEvents } from "../../../src/lib/events-store";
import {
  byChair,
  type SeatingChart,
  type SeatingFeature,
  type SeatingGuest,
  type SeatingRoom,
  type SeatingTable,
} from "../../../src/lib/seating-api";
import { SNAP_CM } from "../../../src/lib/seating-arrange";
import {
  chairPositions,
  HEIGHT_CAP_PX,
  HEIGHT_CAP_SHARE,
  LABEL_MIN_PX,
  MIN_PX_PER_M,
  SEAT_R_CM,
  tableBody,
} from "../../../src/lib/seating-floor";
import { backdrop, over } from "../../test-support/painted";

const ARTIFACTS = "../../../.vitest/attachments/seating";
const THEMES = ["light", "dark"] as const;

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
});

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ media: null, colorScheme: "no-preference" });
});

const table = (id: string, fields: Partial<SeatingTable> = {}): SeatingTable => ({
  id,
  name: id,
  capacity: 8,
  sortOrder: 0,
  kind: "round",
  xCm: null,
  yCm: null,
  rotation: 0,
  seatsA: null,
  ...fields,
});

const guest = (
  id: string,
  firstName: string,
  fields: Partial<SeatingGuest> = {},
): SeatingGuest => ({
  id,
  firstName,
  lastName: "Alpha",
  rsvp: "attending",
  withdrawn: false,
  tableId: null,
  seat: null,
  householdId: null,
  ...fields,
});

const RATIO: SeatingRoom = { ratio: "3:2", widthCm: null, lengthCm: null };

const TABLES: SeatingTable[] = [
  table("Table 1", { sortOrder: 0 }),
  table("Long", { sortOrder: 1, kind: "long", capacity: 10, xCm: 2000, yCm: 900, rotation: 90 }),
  table("Top table", { sortOrder: 2, kind: "top", capacity: 6, xCm: 1400, yCm: 300 }),
];

const GUESTS: SeatingGuest[] = [
  guest("g_ada", "Ada", { tableId: "Table 1", seat: 0 }),
  guest("g_bo", "Bo", { tableId: "Table 1", seat: 1, rsvp: "declined" }),
  guest("g_cy", "Cy", { tableId: "Table 1", seat: 2, rsvp: "maybe" }),
  guest("g_dot", "Dorothea-Margaret", { tableId: "Table 1", seat: 3, rsvp: null }),
  guest("g_eve", "Evangeline-Rosamund", { tableId: "Table 1", seat: 4, withdrawn: true }),
  guest("g_fay", "Fay", { tableId: "Table 1", seat: 5 }),
  guest("g_gil", "Gilberto", { tableId: "Table 1", seat: 6 }),
  guest("g_hal", "Halvard", { tableId: "Table 1", seat: 7 }),
  ...["Ines", "Jules", "Kasimir", "Lorelei", "Maximilian", "Noor", "Octavia", "Pim"].map(
    (name, seat) => guest(`g_long_${seat}`, name, { tableId: "Long", seat }),
  ),
  ...["Quill", "Rafferty", "Sol", "Tamsin"].map((name, seat) =>
    guest(`g_top_${seat}`, name, { tableId: "Top table", seat }),
  ),
];

const DANCE: SeatingFeature = {
  id: "f_dance",
  kind: "dance",
  name: "Dance floor",
  xCm: 1400,
  yCm: 1100,
  rotation: 0,
  widthCm: 500,
  lengthCm: 400,
};

function guestsAt(guests: readonly SeatingGuest[]) {
  const at = new Map<string, SeatingGuest[]>();
  for (const g of guests) {
    if (!g.tableId) continue;
    at.set(g.tableId, [...(at.get(g.tableId) ?? []), g]);
  }
  for (const [key, list] of at) at.set(key, byChair(list));
  return at;
}

function renderFloor(
  opts: {
    room?: SeatingRoom;
    tables?: SeatingTable[];
    guests?: SeatingGuest[];
    features?: SeatingFeature[];
  } = {},
) {
  return render(() => (
    <div class="bg-bg text-text @container/panel min-h-screen p-4">
      <FloorView
        planKey="e:p"
        planName="Plan 1"
        room={opts.room ?? RATIO}
        tables={opts.tables ?? TABLES}
        guestsAt={guestsAt(opts.guests ?? GUESTS)}
        features={opts.features ?? [DANCE]}
      />
    </div>
  ));
}

async function theme(name: (typeof THEMES)[number]) {
  document.documentElement.dataset.theme = name;
  await commands.emulateMedia({ colorScheme: name });
}

const floorSvg = () => screen.getByRole("group", { name: "Floor plan, Plan 1" });
const tableButton = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name},`) }) as unknown as SVGGElement;
const frame = () => document.querySelector<HTMLElement>("[data-floor-frame]")!;
const chairsOf = (top: SVGGElement, below = "") => [
  ...document.querySelectorAll<SVGGElement>(
    `[data-chairs="${top.dataset.table}"] > [data-seat] > [data-chair]${below}`,
  ),
];
const centreOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const overlap = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

async function parkPointer() {
  const spot = document.createElement("div");
  spot.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;z-index:2147483647";
  document.body.append(spot);
  await userEvent.hover(spot);
  spot.remove();
}

async function pick(name: string) {
  await parkPointer();
  tableButton(name).focus();
  await userEvent.keyboard("{Enter}");
  await screen.findByRole("heading", { name });
}

type Rgb = readonly [number, number, number];
const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function rgbOf(color: string): Rgb {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

async function shot(element?: Element) {
  const taken: unknown = await page.screenshot({ element, save: false, base64: true });
  const image = new Image();
  image.src = `data:image/png;base64,${typeof taken === "string" ? taken : (taken as { base64: string }).base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const at = (x: number, y: number): Rgb => {
    const i = (y * image.width + x) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  return { width: image.width, height: image.height, at };
}

type Pixels = Awaited<ReturnType<typeof shot>>;

function crossing(values: number[], fromEnd: boolean): number {
  const order = fromEnd ? values.map((_, i) => values.length - 1 - i) : values.map((_, i) => i);
  for (let k = 1; k < order.length; k += 1) {
    const a = values[order[k - 1]!]!;
    const b = values[order[k]!]!;
    if (a < 0.5 && b >= 0.5) {
      const t = (0.5 - a) / (b - a);
      const at = order[k - 1]! + (fromEnd ? -t : t);
      return at + 0.5;
    }
  }
  return Number.NaN;
}

function discCentre(img: Pixels, ground: Rgb, fill: Rgb): { x: number; y: number } {
  const weight = (rgb: Rgb) => Math.min(1, distance(rgb, ground) / distance(fill, ground));
  const mids = (count: number, line: (k: number) => number[]) => {
    const found: number[] = [];
    for (let k = Math.round(count / 3); k < Math.round((2 * count) / 3); k += 1) {
      const values = line(k);
      found.push((crossing(values, false) + crossing(values, true)) / 2);
    }
    return found.reduce((a, b) => a + b, 0) / found.length;
  };
  return {
    x: mids(img.height, (j) => Array.from({ length: img.width }, (_, i) => weight(img.at(i, j)))),
    y: mids(img.width, (i) => Array.from({ length: img.height }, (_, j) => weight(img.at(i, j)))),
  };
}

const cssColour = (el: Element, property: "fill" | "stroke" | "color") =>
  over(getComputedStyle(el)[property], "rgb(255, 255, 255)");

function painted(colour: string): boolean {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data[3]! > 0;
}

const topOf = (group: Element) => group.querySelectorAll(":scope > rect, :scope > circle")[1]!;

function inBody(t: SeatingTable, group: SVGGraphicsElement, point: DOMPoint): boolean {
  const local = point.matrixTransform(group.getScreenCTM()!.inverse());
  const body = tableBody(t);
  if (body.round) return Math.hypot(local.x, local.y) <= body.r + 0.01;
  return Math.abs(local.x) <= body.w / 2 + 0.01 && Math.abs(local.y) <= body.h / 2 + 0.01;
}

function circleMeetsBox(c: { x: number; y: number; r: number }, box: DOMRect): boolean {
  const nx = Math.max(box.left, Math.min(c.x, box.right));
  const ny = Math.max(box.top, Math.min(c.y, box.bottom));
  return Math.hypot(nx - c.x, ny - c.y) < c.r;
}

const discOf = (circle: Element) => {
  const r = circle.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
};

function renderSeatingFloor() {
  setCachedEvents("wed_1", [
    {
      id: "e_rec",
      name: "Reception",
      slug: "reception",
      sortOrder: 0,
      startAt: "2027-03-01T18:00",
      endAt: "",
      timezone: "UTC",
      address: null,
      description: "",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      imageUrl: null,
      imageCrop: null,
    },
  ]);
  const chart: SeatingChart = {
    event: { id: "e_rec", name: "Reception" },
    plans: [{ id: "p1", name: "Plan 1", selected: true, room: RATIO }],
    planId: "p1",
    tables: TABLES,
    guests: GUESTS,
    features: [DANCE],
    households: [],
  };
  authFetch.mockImplementation(async () => new Response(JSON.stringify(chart), { status: 200 }));
  render(() => (
    <div class="bg-bg text-text @container/panel min-h-screen p-4">
      <SeatingView weddingId="wed_1" weddingSlug="w" canEdit={true} canManage={true} view="floor" />
    </div>
  ));
}

describe("the floor plan in Chromium", () => {
  it("puts every chair where the geometry says, round, long turned 90° and top", async () => {
    await page.viewport(1280, 900);
    renderFloor();
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const off: object[] = [];
    for (const t of TABLES) {
      const group = tableButton(t.name);
      const ctm = group.getScreenCTM()!;
      const expected = chairPositions(t);
      const drawn = [...chairsOf(group, " > circle")];
      expect(drawn).toHaveLength(t.capacity);
      drawn.forEach((circle, i) => {
        const want = new DOMPoint(expected[i]!.x, expected[i]!.y).matrixTransform(ctm);
        const got = centreOf(circle);
        const dx = Math.round((got.x - want.x) * 10) / 10;
        const dy = Math.round((got.y - want.y) * 10) / 10;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) off.push({ table: t.name, i, dx, dy });
      });
      const body = tableBody(t);
      const corners = body.round
        ? [
            [-body.r, -body.r],
            [body.r, body.r],
          ]
        : [
            [-body.w / 2, -body.h / 2],
            [body.w / 2, -body.h / 2],
            [body.w / 2, body.h / 2],
            [-body.w / 2, body.h / 2],
          ];
      const onScreen = corners.map(([x, y]) => new DOMPoint(x, y).matrixTransform(ctm));
      const want = {
        left: Math.min(...onScreen.map((p) => p.x)),
        top: Math.min(...onScreen.map((p) => p.y)),
        right: Math.max(...onScreen.map((p) => p.x)),
        bottom: Math.max(...onScreen.map((p) => p.y)),
      };
      const got = topOf(group).getBoundingClientRect();
      for (const side of ["left", "top", "right", "bottom"] as const) {
        const d = Math.round((got[side] - want[side]) * 10) / 10;
        if (Math.abs(d) > 0.5) off.push({ table: t.name, top: side, d });
      }
    }
    expect(off).toEqual([]);
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "390", width: 390, height: 844 },
  ]) {
    it(`keeps each table's name inside its top, on a halo of the top's colour, at ${viewport.name}`, async () => {
      await page.viewport(viewport.width, viewport.height);
      const named = [
        table("Family table", { capacity: 4, xCm: 500, yCm: 500 }),
        table("Garden party", {
          sortOrder: 1,
          kind: "long",
          capacity: 8,
          xCm: 1400,
          yCm: 700,
          rotation: 90,
        }),
        table("Head of hall", { sortOrder: 2, kind: "top", capacity: 6, xCm: 2000, yCm: 300 }),
      ];
      const outside: object[] = [];
      for (const name of THEMES) {
        await theme(name);
        renderFloor({ tables: named, guests: [], features: [] });
        await waitFor(() => expect(floorSvg()).toBeTruthy());
        await document.fonts.ready;
        for (const t of named) {
          const group = tableButton(t.name) as unknown as SVGGraphicsElement;
          const text = group.querySelector<SVGTextElement>("[data-table-name]");
          expect([t.name, (text?.textContent ?? "").length > 0]).toEqual([t.name, true]);
          const style = getComputedStyle(text!);
          expect([t.name, rgbOf(style.stroke)]).toEqual([
            t.name,
            rgbOf(getComputedStyle(topOf(group)).fill),
          ]);
          const halo = parseFloat(style.strokeWidth) / 2;
          const box = text!.getBBox();
          const ctm = text!.getScreenCTM()!;
          for (const [x, y] of [
            [box.x - halo, box.y],
            [box.x + box.width + halo, box.y],
            [box.x + box.width + halo, box.y + box.height],
            [box.x - halo, box.y + box.height],
          ]) {
            const corner = new DOMPoint(x, y).matrixTransform(ctm);
            if (!inBody(t, group, corner)) {
              outside.push({ name, table: t.name, shown: text!.textContent });
            }
          }
        }
        cleanup();
      }
      expect(outside).toEqual([]);
    });
  }

  it("at 390px keeps chairs at least 18px, names apart and outside their chairs, and the sideways scroll in its own box", async () => {
    await page.viewport(390, 844);
    await theme("light");
    renderFloor();
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const scale = Number(floorSvg().getAttribute("data-scale"));
    expect(scale * 100).toBeGreaterThanOrEqual(MIN_PX_PER_M - 1e-9);

    for (const circle of floorSvg().querySelectorAll("[data-chair] > circle")) {
      const box = circle.getBoundingClientRect();
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(2 * SEAT_R_CM * 0.3 - 0.01);
    }

    expect(frame().scrollWidth).toBeGreaterThan(frame().clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

    const clashes: string[] = [];
    const misplaced: string[] = [];
    for (const t of TABLES) {
      await pick(t.name);
      const labels = [...floorSvg().querySelectorAll("[data-name-label]")];
      expect(labels.length).toBeGreaterThan(0);
      for (const label of labels) {
        expect(
          Number(getComputedStyle(label).fontSize.replace("px", "")) * scale,
        ).toBeGreaterThanOrEqual(LABEL_MIN_PX - 0.01);
      }
      const boxes = labels.map((label) => label.getBoundingClientRect());
      const group = tableButton(t.name);
      const top = topOf(group);
      const topBox = top.getBoundingClientRect();
      const centre = centreOf(top);
      const seated = [...chairsOf(group)]
        .filter((chair) => chair.dataset.chair !== "empty")
        .map((chair) => discOf(chair.querySelector("circle")!));
      expect(seated).toHaveLength(labels.length);
      boxes.forEach((box, i) => {
        const word = `${t.name}: ${labels[i]!.textContent}`;
        if (seated.some((disc) => circleMeetsBox(disc, box)))
          misplaced.push(`${word} over a chair`);
        const overTop =
          top.tagName === "circle" ? circleMeetsBox(discOf(top), box) : overlap(box, topBox);
        if (overTop) misplaced.push(`${word} over the top`);
        const labelOut = Math.hypot(
          box.left + box.width / 2 - centre.x,
          box.top + box.height / 2 - centre.y,
        );
        const chairOut = Math.hypot(seated[i]!.x - centre.x, seated[i]!.y - centre.y);
        if (labelOut <= chairOut) misplaced.push(`${word} on the table's side of its chair`);
      });
      boxes.forEach((a, i) =>
        boxes.slice(i + 1).forEach((b, j) => {
          if (overlap(a, b))
            clashes.push(
              `${t.name}: ${labels[i]!.textContent} / ${labels[i + 1 + j]!.textContent}`,
            );
        }),
      );
    }
    expect(clashes).toEqual([]);
    expect(misplaced).toEqual([]);

    await pick("Table 1");
    frame().scrollLeft = 0;
    await page.screenshot({ path: `${ARTIFACTS}/floor-phone-light.png` });
  });

  it("keeps a 4 × 120 m room inside the height cap, scrolling in its box", async () => {
    await page.viewport(1280, 900);
    renderFloor({
      room: { ratio: "3:2", widthCm: 400, lengthCm: 12000 },
      tables: [table("Table 1", { xCm: 200, yCm: 600 })],
      features: [],
    });
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const cap = Math.min(HEIGHT_CAP_SHARE * window.innerHeight, HEIGHT_CAP_PX);
    expect(frame().getBoundingClientRect().height).toBeLessThanOrEqual(cap + 0.5);
    expect(frame().scrollHeight).toBeGreaterThan(frame().clientHeight);
    expect(screen.getByText("4 m × 120 m room")).toBeTruthy();
  });

  it("lets the height cap set a short wide room's scale, and follows the window as it grows", async () => {
    await page.viewport(1280, 700);
    await theme("light");
    document.documentElement.style.overflowY = "scroll";
    onTestFinished(() => {
      document.documentElement.style.removeProperty("overflow-y");
    });
    renderFloor({
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800 },
      tables: [
        table("Long", { kind: "long", capacity: 8, seatsA: 4, xCm: 400, yCm: 300 }),
        table("Table 2", { sortOrder: 1, capacity: 6, xCm: 400, yCm: 550 }),
        table("Top table", { sortOrder: 2, kind: "top", capacity: 6, xCm: 600, yCm: 80 }),
      ],
      guests: [guest("g_a", "Ada", { tableId: "Long", seat: 0 })],
      features: [{ ...DANCE, xCm: 900, yCm: 550, widthCm: 400, lengthCm: 300 }],
    });
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const fits = (height: number) => {
      const svg = floorSvg().getBoundingClientRect();
      return {
        height: Math.round(svg.height),
        cap: Math.round(Math.min(HEIGHT_CAP_SHARE * height, HEIGHT_CAP_PX)),
        narrower: svg.width < frame().clientWidth,
        scrolls: frame().scrollHeight > frame().clientHeight + 1,
      };
    };
    expect(fits(700)).toEqual({ height: 490, cap: 490, narrower: true, scrolls: false });
    const wide = frame().clientWidth;
    await new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled)));

    await page.viewport(1280, 900);
    await waitFor(() => expect(fits(900).height).toBe(630));
    expect(fits(900)).toEqual({ height: 630, cap: 630, narrower: true, scrolls: false });
    expect(
      frame().clientWidth,
      "the frame keeps its width, so only the window's resize reads the cap",
    ).toBe(wide);
    await page.screenshot({ path: `${ARTIFACTS}/floor-real-size-flags.png` });
  });

  it("paints the focus ring 2px wide outside a selection drawn wider than the body's edge, both themes", async () => {
    await page.viewport(1280, 900);
    const solo = [table("Solo", { capacity: 6, xCm: 1400, yCm: 900 })];
    for (const name of THEMES) {
      await theme(name);
      renderFloor({ tables: solo, guests: [], features: [] });
      await waitFor(() => expect(floorSvg()).toBeTruthy());
      const group = tableButton("Solo");
      const [ring, body] = [...group.querySelectorAll(":scope > circle")];
      const room = floorSvg().querySelector("[data-room]")!;
      const ground = rgbOf(getComputedStyle(room).fill);
      const focus = rgbOf(getComputedStyle(ring!).stroke);

      const rowAt = async () => {
        const img = await shot();
        const { y } = centreOf(group);
        const row = Math.round(y);
        const left = Math.floor(ring!.getBoundingClientRect().left) - 4;
        const right = Math.round(centreOf(group).x);
        const runs: Array<{ ink: Rgb; from: number; width: number }> = [];
        return { img, row, left, right, runs };
      };

      const coverage = (
        img: Pixels,
        row: number,
        from: number,
        to: number,
        ink: Rgb,
        base: Rgb,
      ) => {
        let sum = 0;
        for (let x = from; x < to; x += 1) {
          const rgb = img.at(x, row);
          const w = 1 - distance(rgb, ink) / distance(base, ink);
          sum += Math.max(0, Math.min(1, w));
        }
        return sum;
      };

      group.focus();
      await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(group.getAttribute("aria-pressed")).toBe("true"));
      expect(getComputedStyle(ring!).visibility).toBe("visible");
      const pressed = await rowAt();
      const ringBox = ring!.getBoundingClientRect();
      const bodyBox = body!.getBoundingClientRect();
      const ringWidth = coverage(
        pressed.img,
        pressed.row,
        pressed.left,
        Math.ceil(ringBox.left) + 4,
        focus,
        ground,
      );
      expect([name, Math.round(ringWidth * 2) / 2]).toEqual([name, 2]);
      expect(bodyBox.left - ringBox.right).toBeLessThan(0);
      expect(bodyBox.left - ringBox.left).toBeGreaterThan(2);

      const gold = rgbOf(getComputedStyle(body!).stroke);
      const raised = rgbOf(getComputedStyle(body!).fill);
      const edge = Math.round(bodyBox.left);
      const selectedWidth =
        coverage(pressed.img, pressed.row, edge - 3, edge, gold, ground) +
        coverage(pressed.img, pressed.row, edge, edge + 3, gold, raised);

      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(group.getAttribute("aria-pressed")).toBe("false"));
      const plain = await rowAt();
      const border = rgbOf(getComputedStyle(body!).stroke);
      const plainWidth =
        coverage(plain.img, plain.row, edge - 3, edge, border, ground) +
        coverage(plain.img, plain.row, edge, edge + 3, border, raised);
      expect([name, selectedWidth > plainWidth + 0.5]).toEqual([name, true]);
      expect(getComputedStyle(body!).strokeWidth).toBe("1px");
      cleanup();
    }
  });

  it("draws a turned long table's focus ring round every one of its chairs", async () => {
    await page.viewport(1280, 900);
    const long = table("Long", { kind: "long", capacity: 8, xCm: 1400, yCm: 900, rotation: 90 });
    renderFloor({ tables: [long], guests: [], features: [] });
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const group = tableButton("Long");
    group.focus();
    await userEvent.keyboard("{Enter}");
    const ring = group.querySelector(":scope > rect")!;
    expect(getComputedStyle(ring).visibility).toBe("visible");
    const outer = ring.getBoundingClientRect();
    const chairs = [...chairsOf(group, " > circle")];
    const cut = chairs
      .map((circle) => circle.getBoundingClientRect())
      .filter(
        (box) =>
          box.left < outer.left ||
          box.top < outer.top ||
          box.right > outer.right ||
          box.bottom > outer.bottom,
      );
    expect(chairs).toHaveLength(8);
    expect(cut).toEqual([]);
  });

  it("gives every chair state a shape cue and an edge at 3:1, in both themes", async () => {
    await page.viewport(1280, 900);
    const failures: object[] = [];
    const STATES = ["empty", "attending", "none", "maybe", "declined", "withdrawn"];
    for (const name of THEMES) {
      await theme(name);
      renderFloor();
      await waitFor(() => expect(floorSvg()).toBeTruthy());
      const floor = cssColour(floorSvg().querySelector("[data-room]")!, "fill");
      const chair = (state: string) => floorSvg().querySelector(`[data-chair="${state}"]`)!;
      const shapes = new Map<string, string>();
      for (const state of STATES) {
        const circle = chair(state).querySelector("circle")!;
        const style = getComputedStyle(circle);
        const ringed = style.stroke !== "none" && parseFloat(style.strokeWidth) >= 1;
        const filled = painted(style.fill);
        if (!ringed) failures.push({ name, state, ring: style.stroke, width: style.strokeWidth });
        const edge = Math.max(
          ringed ? contrastRatio(cssColour(circle, "stroke"), floor)! : 0,
          filled ? contrastRatio(cssColour(circle, "fill"), floor)! : 0,
        );
        if (edge < WCAG_UI_MIN) failures.push({ name, state, edge });
        const ring = !ringed ? "none" : style.strokeDasharray === "none" ? "solid" : "dashed";
        const glyph = chair(state).querySelector("[data-glyph]")?.getAttribute("data-glyph");
        const shape = [filled ? "filled" : "hollow", ring, glyph ?? "no glyph"].join(", ");
        const twin = [...shapes].find(([, other]) => other === shape);
        if (twin) failures.push({ name, state, sameShapeAs: twin[0], shape });
        shapes.set(state, shape);
      }
      for (const state of ["maybe", "declined", "withdrawn"]) {
        const fill = cssColour(chair(state).querySelector("circle")!, "fill");
        const glyph = cssColour(chair(state).querySelector("[data-glyph]")!, "color");
        const ratio = contrastRatio(glyph, fill)!;
        if (ratio < WCAG_TEXT_MIN) failures.push({ name, state, ratio });
      }
      if (name === "dark") {
        await pick("Table 1");
        await page.screenshot({ path: `${ARTIFACTS}/floor-desktop-dark.png` });
      }
      cleanup();
    }
    expect(failures).toEqual([]);
  });

  it("fills an attending chair with the Attending mark's gold in light", async () => {
    await page.viewport(1280, 900);
    await theme("light");
    renderFloor();
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const circle = floorSvg().querySelector('[data-chair="attending"] circle')!;
    const mark = document.createElement("div");
    mark.style.color = "var(--status-yes)";
    document.body.append(mark);
    const gold = cssColour(mark, "color");
    mark.remove();
    expect(cssColour(circle, "fill")).toBe(gold);
  });

  it("keeps each glyph upright and centred in its chair on a table turned 90°", async () => {
    await page.viewport(1280, 900);
    await theme("dark");
    const turned = table("Turned", { capacity: 6, xCm: 300, yCm: 200, rotation: 90 });
    renderFloor({
      room: { ratio: "3:2", widthCm: 600, lengthCm: 400 },
      tables: [turned],
      guests: [
        guest("g_m", "May", { tableId: "Turned", seat: 0, rsvp: "maybe" }),
        guest("g_d", "Dee", { tableId: "Turned", seat: 1, rsvp: "declined" }),
        guest("g_w", "Wyn", { tableId: "Turned", seat: 2, withdrawn: true }),
      ],
      features: [],
    });
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    const off: object[] = [];
    const ground = rgbOf(getComputedStyle(floorSvg().querySelector("[data-room]")!).fill);
    const floorShot = await shot(floorSvg());
    const svgBox = floorSvg().getBoundingClientRect();
    const origin = { x: Math.floor(svgBox.left), y: Math.floor(svgBox.top) };
    for (const mark of floorSvg().querySelectorAll<SVGGElement>("[data-chair]")) {
      const glyph = mark.querySelector<SVGGElement>("[data-glyph]");
      if (!glyph) continue;
      const m = glyph.getScreenCTM()!;
      expect([mark.dataset.chair, Math.abs(m.b) < 1e-6, Math.abs(m.c) < 1e-6, m.a > 0]).toEqual([
        mark.dataset.chair,
        true,
        true,
        true,
      ]);
      const circle = mark.querySelector("circle")!;
      const fill = rgbOf(getComputedStyle(circle).fill);
      const box = circle.getBoundingClientRect();
      const x0 = Math.floor(box.left) - origin.x - 2;
      const y0 = Math.floor(box.top) - origin.y - 2;
      const img: Pixels = {
        width: Math.ceil(box.right) - Math.floor(box.left) + 4,
        height: Math.ceil(box.bottom) - Math.floor(box.top) + 4,
        at: (x, y) => floorShot.at(x0 + x, y0 + y),
      };
      const middle = discCentre(img, ground, fill);
      const inner = (box.width / 2) * 0.8;
      let ink = { sum: 0, x: 0, y: 0 };
      for (let j = 0; j < img.height; j += 1) {
        for (let i = 0; i < img.width; i += 1) {
          if (Math.hypot(i + 0.5 - middle.x, j + 0.5 - middle.y) > inner) continue;
          const d = distance(img.at(i, j), fill);
          if (d <= 30) continue;
          ink = { sum: ink.sum + d, x: ink.x + d * (i + 0.5), y: ink.y + d * (j + 0.5) };
        }
      }
      const dx = Math.round((ink.x / ink.sum - middle.x) * 100) / 100;
      const dy = Math.round((ink.y / ink.sum - middle.y) * 100) / 100;
      if (!(Math.abs(dx) <= 0.3 && Math.abs(dy) <= 0.3))
        off.push({ chair: mark.dataset.chair, dx, dy });
    }
    expect(off).toEqual([]);
  });

  it("runs a long table's name along its long side, whole and upright, when it is turned 90° at 1280", async () => {
    await page.viewport(1280, 900);
    renderFloor({
      tables: [
        table("Long table", {
          kind: "long",
          capacity: 8,
          seatsA: 4,
          xCm: 1400,
          yCm: 900,
          rotation: 90,
        }),
      ],
      guests: [],
      features: [],
    });
    await waitFor(() => expect(floorSvg()).toBeTruthy());
    await document.fonts.ready;
    const text = tableButton("Long table").querySelector<SVGTextElement>("[data-table-name]")!;
    const ctm = text.getScreenCTM()!;
    expect({
      shown: text.textContent,
      turn: Math.round((Math.atan2(ctm.b, ctm.a) * 180) / Math.PI),
    }).toEqual({ shown: "Long table", turn: 90 });
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "390", width: 390, height: 844 },
  ]) {
    it(`keeps every first name inside the drawing, whichever table is chosen, at ${viewport.name}`, async () => {
      await page.viewport(viewport.width, viewport.height);
      renderSeatingFloor();
      await waitFor(() => expect(floorSvg()).toBeTruthy());
      await document.fonts.ready;
      const clipped: object[] = [];
      for (const t of TABLES) {
        await pick(t.name);
        const drawn = floorSvg().getBoundingClientRect();
        for (const label of floorSvg().querySelectorAll("[data-name-label]")) {
          const box = label.getBoundingClientRect();
          if (
            box.left < drawn.left - 0.5 ||
            box.top < drawn.top - 0.5 ||
            box.right > drawn.right + 0.5 ||
            box.bottom > drawn.bottom + 0.5
          ) {
            clipped.push({ table: t.name, name: label.textContent });
          }
        }
      }
      await page.screenshot({ path: `${ARTIFACTS}/floor-names-${viewport.name}.png` });
      expect(clipped).toEqual([]);
    });
  }

  for (const viewport of [
    {
      name: "1280",
      width: 1280,
      height: 800,
      want: { scrollsSideways: false, widerThanFrame: false, heldAt30: false },
    },
    {
      name: "390",
      width: 390,
      height: 844,
      want: { scrollsSideways: true, widerThanFrame: true, heldAt30: true },
    },
  ]) {
    it(`fits a ratio room beside Not seated on a laptop, and scrolls it in its own box on a phone, at ${viewport.name}`, async () => {
      await page.viewport(viewport.width, viewport.height);
      renderSeatingFloor();
      await waitFor(() => expect(floorSvg()).toBeTruthy());
      expect(screen.queryByRole("button", { name: "Add table" })).toBeNull();
      expect(screen.getByRole("region", { name: "Not seated" })).toBeTruthy();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
      const perM = Number(floorSvg().getAttribute("data-scale")) * 100;
      expect({
        scrollsSideways: frame().scrollWidth > frame().clientWidth,
        widerThanFrame: floorSvg().getBoundingClientRect().width > frame().clientWidth + 0.5,
        heldAt30: Math.abs(perM - MIN_PX_PER_M) < 0.01,
      }).toEqual(viewport.want);
    });
  }
});

async function mouse(
  type: "mouseMoved" | "mousePressed" | "mouseReleased",
  at: { x: number; y: number },
) {
  await cdp().send("Input.dispatchMouseEvent", {
    type,
    x: at.x,
    y: at.y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: type === "mouseMoved" ? 0 : 1,
  });
}

const aFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

interface Write {
  method: string;
  url: string;
  body: unknown;
}

function renderArrange(chart: SeatingChart) {
  const writes: Write[] = [];
  setCachedEvents("wed_1", [
    {
      id: "e_rec",
      name: "Reception",
      slug: "reception",
      sortOrder: 0,
      startAt: "2027-03-01T18:00",
      endAt: "",
      timezone: "UTC",
      address: null,
      description: "",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      imageUrl: null,
      imageCrop: null,
    },
  ]);
  authFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method === "GET") return new Response(JSON.stringify(chart), { status: 200 });
    writes.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  render(() => (
    <div class="bg-bg text-text @container/panel min-h-screen p-4">
      <SeatingView weddingId="wed_1" weddingSlug="w" canEdit={true} canManage={true} view="floor" />
    </div>
  ));
  return writes;
}

const REAL: SeatingRoom = { ratio: "3:2", widthCm: 2800, lengthCm: 1800 };

const ARRANGED: SeatingChart = {
  event: { id: "e_rec", name: "Reception" },
  plans: [{ id: "p1", name: "Plan 1", selected: true, room: REAL }],
  planId: "p1",
  tables: [
    table("Top table", { sortOrder: 0, kind: "top", capacity: 6, xCm: 1400, yCm: 300 }),
    table("Table 1", { sortOrder: 1, xCm: 600, yCm: 1100 }),
    table("Table 2", { sortOrder: 2, xCm: 900, yCm: 1100 }),
    table("Long", { sortOrder: 3, kind: "long", capacity: 10, xCm: 2100, yCm: 1200 }),
  ],
  guests: [],
  features: [{ ...DANCE, xCm: 2100, yCm: 1300 }],
  households: [],
};

describe("Arrange room in Chromium", () => {
  it("follows a real pointer drag 1:1, settles the table on the 25 cm grid, and saves it once", async () => {
    await page.viewport(1280, 1500);
    const writes = renderArrange(ARRANGED);
    await userEvent.click(await screen.findByRole("radio", { name: "Arrange room" }));
    await screen.findByRole("button", { name: "Undo" });
    const svg = floorSvg() as unknown as SVGSVGElement;
    const scale = Number(svg.dataset.scale);
    const item = tableButton("Top table");
    const from = centreOf(item);
    const start = { x: Math.round(from.x), y: Math.round(from.y) };
    const by = { x: 137, y: 91 };

    await mouse("mouseMoved", start);
    await mouse("mousePressed", start);
    await mouse("mouseMoved", { x: start.x + 6, y: start.y + 4 });
    await mouse("mouseMoved", { x: start.x + by.x, y: start.y + by.y });
    await aFrame();
    await aFrame();
    expect(svg.hasAttribute("data-dragging")).toBe(true);
    expect(tableButton("Top table").getAttribute("aria-pressed")).toBe("true");
    const mid = centreOf(tableButton("Top table"));
    expect(Math.abs(mid.x - (from.x + by.x))).toBeLessThan(1.5);
    expect(Math.abs(mid.y - (from.y + by.y))).toBeLessThan(1.5);
    await mouse("mouseReleased", { x: start.x + by.x, y: start.y + by.y });

    const want = {
      xCm: Math.round((1400 + by.x / scale) / SNAP_CM) * SNAP_CM,
      yCm: Math.round((300 + by.y / scale) / SNAP_CM) * SNAP_CM,
    };
    await waitFor(() => expect(writes).toHaveLength(1));
    const [save] = writes;
    expect(save!.method).toBe("PATCH");
    expect(save!.url).toMatch(/\/weddings\/wed_1\/seating\/plans\/p1\/layout$/);
    const moved = (save!.body as { tables: Array<{ id: string; xCm: number; yCm: number }> })
      .tables;
    expect(moved).toEqual([
      {
        id: "Top table",
        xCm: want.xCm,
        yCm: want.yCm,
        rotation: 0,
        was: { xCm: 1400, yCm: 300, rotation: 0 },
      },
    ]);
    expect(want.xCm % SNAP_CM).toBe(0);
    expect(want.yCm % SNAP_CM).toBe(0);
    await screen.findByText(/^Moved Top table\./);
    expect(tableButton("Top table").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("region", { name: "Top table settings" })).toBeTruthy();
    expect(svg.hasAttribute("data-dragging")).toBe(false);
    await waitFor(() => expect(svg.querySelector("[data-settling]")).toBeNull());
    expect(writes).toHaveLength(1);
    await page.screenshot({ path: `${ARTIFACTS}/arrange-drag-settled.png` });
  });

  it("outlines a clash hatched and solid and a walkway problem dashed, in --warn light and --warn-mark dark", async () => {
    await page.viewport(1280, 1500);
    const clash = ["Long", "f_dance"];
    const walkway = ["Table 1", "Table 2"];

    renderArrange(ARRANGED);
    await userEvent.click(await screen.findByRole("radio", { name: "Arrange room" }));
    await screen.findByRole("button", { name: "Undo" });
    const svg = floorSvg() as unknown as SVGSVGElement;
    const outline = (id: string) =>
      svg.querySelector<SVGGElement>(`[data-item="${CSS.escape(id)}"] > [data-footprint]`);

    for (const name of THEMES) {
      await theme(name);
      const ink = rgbOf(
        getComputedStyle(document.documentElement).getPropertyValue(
          name === "light" ? "--warn" : "--warn-mark",
        ),
      );
      for (const id of clash) {
        const shape = outline(id)!.lastElementChild as SVGElement;
        expect(outline(id)!.dataset.footprint).toBe("clash");
        const style = getComputedStyle(shape);
        expect(style.fill).toMatch(/^url\(/);
        expect(style.strokeDasharray).toBe("none");
        expect(style.strokeWidth).toBe("1.5px");
        expect(rgbOf(style.stroke)).toEqual(ink);
      }
      for (const id of walkway) {
        const shape = outline(id)!.lastElementChild as SVGElement;
        expect(outline(id)!.dataset.footprint).toBe("walkway");
        const style = getComputedStyle(shape);
        expect(style.fill).toBe("none");
        expect(style.strokeDasharray.replace(/px/g, "")).toMatch(/^6,? 4$/);
        expect(rgbOf(style.stroke)).toEqual(ink);
      }
      const pattern = svg.querySelector("[data-footprint] pattern")!;
      expect(rgbOf(getComputedStyle(pattern.querySelector("line")!).stroke)).toEqual(ink);
      const dance = [...svg.querySelector('[data-item="f_dance"]')!.children];
      const face = dance.findIndex((c) => c.tagName === "rect" && c.getAttribute("rx") === "4");
      expect(face).toBeGreaterThan(-1);
      expect(dance.findIndex((c) => c.hasAttribute("data-footprint"))).toBeGreaterThan(face);
      await page.screenshot({ path: `${ARTIFACTS}/arrange-outlines-${name}.png` });
    }
  });

  it("holds DESIGN.md's --floor-flag contrast on the floor, and 3:1 on a clash's wash, in both themes", async () => {
    await page.viewport(1280, 1500);
    renderArrange(ARRANGED);
    await userEvent.click(await screen.findByRole("radio", { name: "Arrange room" }));
    await screen.findByRole("button", { name: "Undo" });
    const svg = floorSvg() as unknown as SVGSVGElement;
    const want = { light: 5.28, dark: 10.87 };
    for (const name of THEMES) {
      await theme(name);
      const ground = svg.querySelector(".fill-surface-sunk")!;
      const floor = over(getComputedStyle(ground).fill, backdrop(frame()));
      const outline = svg.querySelector('[data-item="Long"] > [data-footprint="clash"]')!;
      const flag = over(getComputedStyle(outline.lastElementChild!).stroke, floor);
      const wash = over(getComputedStyle(outline.querySelector("pattern rect")!).fill, floor);
      expect(Math.abs(contrastRatio(flag, floor)! - want[name])).toBeLessThan(0.1);
      expect(contrastRatio(flag, wash)!).toBeGreaterThanOrEqual(WCAG_UI_MIN);
    }
  });

  it("names each Add group by its caption, and keeps a focused row's 2px outline under forced colours", async () => {
    await page.viewport(1280, 1500);
    renderArrange(ARRANGED);
    await userEvent.click(await screen.findByRole("radio", { name: "Arrange room" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    for (const name of ["Tables", "Room", "Several at once"]) {
      expect(screen.getByRole("group", { name })).toBeTruthy();
    }
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "forced-colors", value: "active" }],
    });
    onTestFinished(async () => {
      await cdp().send("Emulation.setEmulatedMedia", { features: [] });
    });
    const row = screen.getByRole("button", { name: /Long table/ });
    row.focus();
    await userEvent.keyboard("{ArrowDown}{ArrowUp}");
    const focused = document.activeElement as HTMLElement;
    expect(focused.matches("[data-add]:focus-visible")).toBe(true);
    const style = getComputedStyle(focused);
    expect([style.outlineStyle, style.outlineWidth]).toEqual(["solid", "2px"]);
    expect(focused.hasAttribute("data-highlighted")).toBe(true);
    await page.screenshot({ path: `${ARTIFACTS}/arrange-add-forced-colors.png` });
  });

  it("puts a dragged table back on Escape without a save, and undoes a drop with Ctrl+Z", async () => {
    await page.viewport(1280, 1500);
    const writes = renderArrange(ARRANGED);
    await userEvent.click(await screen.findByRole("radio", { name: "Arrange room" }));
    await screen.findByRole("button", { name: "Undo" });
    const svg = floorSvg() as unknown as SVGSVGElement;
    const from = centreOf(tableButton("Top table"));
    const start = { x: Math.round(from.x), y: Math.round(from.y) };

    await mouse("mouseMoved", start);
    await mouse("mousePressed", start);
    await mouse("mouseMoved", { x: start.x + 8, y: start.y + 4 });
    await mouse("mouseMoved", { x: start.x + 120, y: start.y + 60 });
    await aFrame();
    expect(svg.hasAttribute("data-dragging")).toBe(true);
    await userEvent.keyboard("{Escape}");
    await mouse("mouseReleased", { x: start.x + 120, y: start.y + 60 });
    await screen.findByText("Put Top table back.");
    await waitFor(() => expect(svg.querySelector("[data-settling]")).toBeNull());
    const back = centreOf(tableButton("Top table"));
    expect(Math.abs(back.x - from.x)).toBeLessThan(1.5);
    expect(Math.abs(back.y - from.y)).toBeLessThan(1.5);
    expect(writes).toEqual([]);

    await mouse("mouseMoved", start);
    await mouse("mousePressed", start);
    await mouse("mouseMoved", { x: start.x + 8, y: start.y + 4 });
    await mouse("mouseMoved", { x: start.x + 100, y: start.y });
    await mouse("mouseReleased", { x: start.x + 100, y: start.y });
    await screen.findByText(/^Moved Top table\./);
    await userEvent.keyboard("{Control>}z{/Control}");
    await screen.findByText(/^Undone: Moved Top table\./);
    expect(svg.querySelector("[data-settling]")).toBeNull();
    await waitFor(() => expect(writes).toHaveLength(2));
    const undone = (writes[1]!.body as { tables: Array<{ xCm: number; yCm: number }> }).tables[0]!;
    expect([undone.xCm, undone.yCm]).toEqual([1400, 300]);
  });
});

const PARTY: SeatingChart = {
  ...ARRANGED,
  tables: [
    table("Table 1", { sortOrder: 0, capacity: 4, xCm: 600, yCm: 500 }),
    table("Spare", { sortOrder: 1, xCm: 1400, yCm: 500 }),
    table("Apart", { sortOrder: 2, capacity: 16, xCm: 2200, yCm: 500 }),
  ],
  guests: [
    ...["Ada", "Bo", "Cy", "Dot"].map((name, seat) =>
      guest(`g_one_${seat}`, name, { tableId: "Table 1", seat }),
    ),
    ...["Eve", "Fay", "Gil", "Hal", "Ian", "Jo", "Kay", "Lou"].map((name, i) =>
      guest(`g_apart_${i}`, name, { tableId: "Apart", seat: i * 2 + 1 }),
    ),
    ...["Ines", "Jules", "Kit"].map((name, i) =>
      guest(`g_charlie_${i}`, name, { lastName: "Charlie", householdId: "h_charlie" }),
    ),
  ],
  features: [],
  households: [{ id: "h_charlie", name: "Charlie" }],
};

describe("seating guests on the floor in Chromium", () => {
  it("draws the preview chair, its plus and the fits tag at their contrast, and dims a table too small, both themes", async () => {
    await page.viewport(1280, 1200);
    const measured: Record<string, Record<string, number>> = {};
    for (const name of THEMES) {
      await theme(name);
      renderArrange(PARTY);
      await userEvent.click(await screen.findByRole("button", { name: /^Seat 3 together/ }));
      const banner = await waitFor(() => {
        const found = document.querySelector("[data-pick-banner]");
        expect(found).not.toBeNull();
        return found!;
      });
      expect(banner.textContent).toContain("Charlie");
      expect(tableButton("Table 1").hasAttribute("data-dimmed")).toBe(true);
      expect(tableButton("Table 1").getAttribute("opacity")).toBe("0.5");
      expect(tableButton("Spare").getAttribute("data-fits")).toBe("3");
      expect(tableButton("Apart").hasAttribute("data-dimmed")).toBe(false);
      const tag = (t: string) => tableButton(t).querySelector("[data-fits-tag]")!;
      expect(tag("Spare").textContent).toBe("fits 3");
      expect(tag("Apart").textContent).toMatch(/^3 free/);
      expect(tableButton("Apart").getAttribute("aria-label")).toContain("3 free, apart");

      const top = (t: string) => cssColour(topOf(tableButton(t)), "fill");
      const ink = (t: string) => over(getComputedStyle(tag(t)).fill, top(t));
      const fits = contrastRatio(ink("Spare"), top("Spare"))!;
      const apart = contrastRatio(ink("Apart"), top("Apart"))!;

      await userEvent.hover(chairsOf(tableButton("Spare"))[0]!);
      await waitFor(() =>
        expect(document.querySelectorAll('[data-chairs="Spare"] > [data-preview]')).toHaveLength(3),
      );
      const floor = cssColour(floorSvg().querySelector("[data-room]")!, "fill");
      const preview = floorSvg().querySelector('[data-chair="preview"]')!;
      const circle = preview.querySelector("circle")!;
      expect(preview.querySelector("[data-glyph]")?.getAttribute("data-glyph")).toBe("plus");
      const ring = contrastRatio(cssColour(circle, "stroke"), floor)!;
      const wash = over(getComputedStyle(circle).fill, floor);
      const plus = contrastRatio(cssColour(preview.querySelector("[data-glyph]")!, "color"), wash)!;
      const incoming = floorSvg().querySelector('[data-name-label="incoming"]')!;
      expect(incoming.textContent).toBe("Ines");
      const nameOnFloor = contrastRatio(cssColour(incoming, "fill"), floor)!;
      measured[name] = { ring, plus, fits, apart, nameOnFloor };
      expect(ring).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      expect(plus).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      expect(fits).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      expect(apart).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      expect(nameOnFloor).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      await page.screenshot({ path: `${ARTIFACTS}/seat-party-preview-${name}.png` });
      cleanup();
    }
    await commands.writeFile(
      ".vitest/attachments/seating/seat-party-contrast.json",
      JSON.stringify(measured, null, 2),
    );
  });

  it("tags a small table with only the words its top holds, whole characters and an ellipsis, inside the top, both themes", async () => {
    await page.viewport(400, 900);
    const chart: SeatingChart = {
      ...PARTY,
      tables: [
        table("Table 1", { sortOrder: 0, capacity: 4, xCm: 600, yCm: 500 }),
        table("Spare", { sortOrder: 1, xCm: 1400, yCm: 500 }),
        table("Apart", { sortOrder: 2, capacity: 6, xCm: 2200, yCm: 500 }),
      ],
    };
    for (const name of THEMES) {
      await theme(name);
      renderArrange(chart);
      await userEvent.click(await screen.findByRole("button", { name: /^Seat 3 together/ }));
      await waitFor(() => expect(document.querySelector("[data-pick-banner]")).toBeTruthy());
      await document.fonts.ready;
      frame().scrollIntoView({ block: "center" });
      tableButton("Spare").scrollIntoView({ block: "center", inline: "center" });
      const outside: object[] = [];
      const shown: string[] = [];
      for (const t of ["Spare", "Apart"]) {
        const group = tableButton(t);
        const tag = group.querySelector<SVGTextElement>("[data-fits-tag]");
        if (!tag) continue;
        shown.push(`${t}: ${tag.textContent}`);
        const box = tag.getBoundingClientRect();
        const top = topOf(group).getBoundingClientRect();
        if (
          box.left < top.left - 0.5 ||
          box.right > top.right + 0.5 ||
          box.top < top.top - 0.5 ||
          box.bottom > top.bottom + 0.5
        ) {
          outside.push({ name, table: t, words: tag.textContent });
        }
      }
      expect(outside).toEqual([]);
      expect(shown.length).toBeGreaterThan(0);
      await page.screenshot({ path: `${ARTIFACTS}/fits-tag-narrow-${name}-fix.png` });
      cleanup();
    }
  });

  it("opens a chair's menu as the bottom sheet, wholly on screen, in a 400px window with a fine pointer, both themes", async () => {
    await page.viewport(400, 900);
    const chart: SeatingChart = {
      ...PARTY,
      tables: [table("Table 1", { sortOrder: 0, capacity: 4, xCm: 600, yCm: 500 })],
      guests: [guest("g_ada", "Ada", { tableId: "Table 1", seat: 1 })],
      households: [],
    };
    for (const name of THEMES) {
      await theme(name);
      renderArrange(chart);
      await pick("Table 1");
      const chair = document.querySelector<SVGGElement>(
        '[data-chairs="Table 1"] > [data-seat="1"]',
      )!;
      chair.focus();
      await userEvent.keyboard("{Enter}");
      const sheet = await screen.findByRole("dialog");
      await waitFor(() => {
        const box = sheet.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(innerWidth);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.bottom).toBeLessThanOrEqual(innerHeight + 0.5);
        expect(box.height).toBeGreaterThan(0);
      });
      expect(sheet.getBoundingClientRect().bottom).toBeGreaterThan(innerHeight - 2);
      await page.screenshot({ path: `${ARTIFACTS}/chair-sheet-narrow-${name}-fix.png` });
      cleanup();
    }
  });

  it("keeps a Not seated row on one line with its reply badge, and sets the aside offer at the status words' size with a focus ring, both themes", async () => {
    await page.viewport(1280, 1000);
    const chart: SeatingChart = {
      ...PARTY,
      tables: [table("Table 1", { sortOrder: 0, capacity: 6, xCm: 600, yCm: 500 })],
      guests: [
        guest("g_cy", "Cy", { lastName: "Charlie", householdId: "h_charlie" }),
        guest("g_di", "Di", { lastName: "Charlie", householdId: "h_charlie", rsvp: null }),
      ],
      households: [{ id: "h_charlie", name: "Charlie" }],
    };
    for (const name of THEMES) {
      await theme(name);
      renderArrange(chart);
      const read = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
        if (init.method === "PUT" && /\/guests\/[^/]+$/.test(url)) {
          const sent = JSON.parse(String(init.body)) as { tableId: string; seat?: number };
          return new Response(
            JSON.stringify({ guestId: "g_cy", tableId: sent.tableId, seat: sent.seat ?? 0 }),
            {
              status: 200,
            },
          );
        }
        return read(url, init);
      });
      const di = await screen.findByText("Di Charlie");
      const row = di.closest("li")!;
      const rowBox = row.getBoundingClientRect();
      const badge = row.querySelector("[data-rsvp-badge]")!.getBoundingClientRect();
      const seat = screen.getByRole("button", { name: "Seat Di Charlie" }).getBoundingClientRect();
      expect(badge.bottom).toBeLessThanOrEqual(rowBox.bottom);
      expect(seat.bottom).toBeLessThanOrEqual(rowBox.bottom);
      expect(Math.abs(seat.top + seat.height / 2 - (badge.top + badge.height / 2))).toBeLessThan(6);
      expect(rowBox.height).toBeLessThan(48);

      await pick("Table 1");
      const chair = document.querySelector<SVGGElement>(
        '[data-chairs="Table 1"] > [data-seat="0"]',
      )!;
      chair.focus();
      await userEvent.keyboard("{Enter}");
      await userEvent.click(await screen.findByRole("button", { name: /^Cy Charlie/ }));
      await waitFor(() => expect(document.querySelector("[data-aside-offer]")).toBeTruthy());
      const offer = document.querySelector<HTMLElement>("[data-aside-offer] button")!;
      const words = document.querySelector<HTMLElement>('[data-seating-part="status"]')!;
      expect(getComputedStyle(offer).fontSize).toBe(getComputedStyle(words).fontSize);
      offer.focus();
      await userEvent.keyboard("{Tab}{Shift>}{Tab}{/Shift}");
      expect(document.activeElement).toBe(offer);
      expect(getComputedStyle(offer).outlineStyle).toBe("solid");
      expect(parseFloat(getComputedStyle(offer).outlineWidth)).toBeGreaterThanOrEqual(2);
      document.querySelector("[data-aside-offer]")!.scrollIntoView({ block: "center" });
      await page.screenshot({ path: `${ARTIFACTS}/aside-offer-${name}-fix.png` });
      cleanup();
    }
  });
});

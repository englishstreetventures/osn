import { render, screen } from "@tools/solid-testing";
import type { Mock } from "vitest";
import { cdp, commands } from "vitest/browser";

import SeatingView from "../../src/components/SeatingView";
import { setCachedEvents } from "../../src/lib/events-store";
import type {
  SeatingChart,
  SeatingGuest,
  SeatingRoom,
  SeatingTable,
} from "../../src/lib/seating-api";

/** A write the floor sent: its method, address and body. */
export interface Write {
  method: string;
  url: string;
  body: unknown;
}

/** A round table of 8 at no stored place, `fields` over it. */
export const table = (id: string, fields: Partial<SeatingTable> = {}): SeatingTable => ({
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

/** An attending guest of the Alpha family with no table, `fields` over it. */
export const guest = (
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

/** A 28 m × 18 m room. */
export const REAL: SeatingRoom = { ratio: "3:2", widthCm: 2800, lengthCm: 1800 };

/** One event, one plan in use, the tables and guests given. */
export const chartWith = (
  fields: Pick<SeatingChart, "tables" | "guests"> & Partial<SeatingChart>,
): SeatingChart => ({
  event: { id: "e_rec", name: "Reception" },
  plans: [{ id: "p1", name: "Plan 1", selected: true, room: REAL }],
  planId: "p1",
  features: [],
  households: [],
  ...fields,
});

/**
 * Seating on Floor (or `view`) for an editor, its reads answered with `chart` and its
 * writes answered as the API answers them (a seat lands where it was sent, a
 * seats batch lands every move), each write kept in the list returned.
 */
export function renderSeating(
  authFetch: Mock,
  chart: SeatingChart,
  view: "floor" | "list" = "floor",
): Write[] {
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
    const body = init.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
    writes.push({ method, url, body });
    if (method === "PUT" && url.endsWith("/seats")) {
      const { seats } = body as {
        seats: Array<{ guestId: string; tableId: string | null; seat: number | null }>;
      };
      return Response.json({
        seats: seats.map(({ guestId, tableId, seat }) => ({ guestId, tableId, seat })),
      });
    }
    const one = /\/guests\/([^/?]+)$/.exec(url);
    if (method === "PUT" && one) {
      const sent = body as { tableId: string | null; seat?: number };
      return Response.json({
        guestId: one[1],
        tableId: sent.tableId,
        seat: sent.tableId === null ? null : (sent.seat ?? 0),
      });
    }
    return Response.json({ ok: true });
  });
  render(() => (
    <div class="bg-bg text-text @container/panel min-h-screen p-4">
      <SeatingView weddingId="wed_1" weddingSlug="w" canEdit={true} canManage={true} view={view} />
    </div>
  ));
  return writes;
}

/** Sets the page's theme and the colour scheme the browser reports. */
export async function theme(name: "light" | "dark") {
  document.documentElement.dataset.theme = name;
  await commands.emulateMedia({ colorScheme: name });
}

/** The floor's button for the table whose label starts with `name`. */
export const tableButton = (name: string) =>
  screen.getByRole("button", {
    name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")},`),
  }) as unknown as SVGGElement;

/** The chair group of table `id` at `seat`. */
export const chairOf = (id: string, seat: number) =>
  document.querySelector<SVGGElement>(`[data-chairs="${id}"] > [data-seat="${seat}"]`)!;

/** The chairs of table `id` now drawn as preview chairs. */
export const previewSeats = (id: string) =>
  [...document.querySelectorAll<SVGGElement>(`[data-chairs="${id}"] > [data-preview]`)].map(
    (chair) => Number(chair.dataset.seat),
  );

/** The writes that change seats, as `guest@table#seat` per move. */
export const seatWrites = (writes: readonly Write[]) =>
  writes
    .filter((w) => w.method === "PUT")
    .map((w) => {
      if (w.url.endsWith("/seats")) {
        const { seats } = w.body as {
          seats: Array<{ guestId: string; tableId: string | null; seat: number | null }>;
        };
        return seats.map((m) => `${m.guestId}@${m.tableId}#${m.seat}`).join(",");
      }
      const id = /\/guests\/([^/?]+)$/.exec(w.url)?.[1];
      const sent = w.body as { tableId: string | null; seat?: number };
      return `${id}@${sent.tableId}#${sent.seat ?? "-"}`;
    });

/** The middle of an element on screen. */
export const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** A real mouse event through the DevTools protocol, left button. */
export async function mouse(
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

/** Presses `from` and moves past the drag threshold, leaving the button down. */
export async function lift(from: Element) {
  const at = centre(from);
  await mouse("mouseMoved", at);
  await mouse("mousePressed", at);
  await mouse("mouseMoved", { x: at.x + 10, y: at.y + 10 });
}

/** A guest's row in Not seated, by their full name. */
export const notSeatedRow = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-seating-part="unseated"] li')].find((li) =>
    li.textContent?.includes(name),
  )!;

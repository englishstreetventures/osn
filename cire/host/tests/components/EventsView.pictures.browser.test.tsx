import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => null }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => (path.startsWith("data:") ? path : `https://api.test${path}`),
}));

import { __resetEventsCache, type EventRow } from "../../src/lib/events-store";
import { setBrowserText } from "../test-support/browser-text";
import { cardButton, eventForm } from "../test-support/event-page";
import { createEventServer, eventRow, json } from "../test-support/event-server";
import { type PageOptions, renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { pictureViewport, settle, type Theme } from "../test-support/picture-each";
import { resetViewCaches } from "../test-support/view-caches";

const SHOTS = "../../../../e2e-artifacts/cire-host/events";
const LONG = "Unbrokeneventnamethatrunsonandonwithoutasinglebreakinituntilitreachestheeightieth";
const LINK = `https://maps.example.com/shuttle/${"a1b2c3d4".repeat(20)}`;

function photo(from: string, to: string): string {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [640, 400];
  const ink = canvas.getContext("2d")!;
  const fill = ink.createLinearGradient(0, 0, 640, 400);
  fill.addColorStop(0, from);
  fill.addColorStop(1, to);
  ink.fillStyle = fill;
  ink.fillRect(0, 0, 640, 400);
  ink.fillStyle = "rgb(255 255 255 / 40%)";
  ink.beginPath();
  ink.arc(320, 200, 110, 0, 7);
  ink.fill();
  return canvas.toDataURL("image/png");
}

const WELCOME = eventRow({
  id: "evt_0",
  name: "Welcome drinks",
  startAt: "2026-11-13T18:00:00+11:00",
  endAt: "2026-11-13T21:00:00+11:00",
  venueName: "The Terrace",
  address: "9 Harbour Street, Sydney NSW 2000",
  dressCodeDescription: "Smart casual",
});

const threeEvents = (): EventRow[] => [
  WELCOME,
  eventRow({
    id: "evt_1",
    name: "Ceremony",
    sortOrder: 1,
    venueName: "St Mary's",
    address: "12 Chapel Street, Newtown NSW 2042",
    description: "Please be seated by a quarter to three.",
    dressCodeDescription: "Formal. No white, please.",
    dressCodePalette: [
      { name: "Sage", color: "#9caf88" },
      { name: "Blush", color: "#e8b4b8" },
    ],
    gettingThere: "Park on Chapel Street. Newtown station is a ten-minute walk.",
    runOfShow: [
      { time: "15:00", label: "Doors open" },
      { time: "15:30", label: "Vows" },
    ],
    childrenPolicy: "adults_only",
    mapsUrl: "https://maps.example.com/st-marys",
    pinterestUrl: "https://www.pinterest.com/board",
    imageUrl: photo("#6b8f71", "#e9d8a6"),
  }),
  eventRow({
    id: "evt_2",
    name: "Reception",
    sortOrder: 2,
    startAt: "2026-11-14T18:00:00+11:00",
    endAt: "2026-11-15T01:00:00+11:00",
    venueName: "The Glasshouse",
    imageUrl: photo("#2f3e46", "#ca6702"),
  }),
];

const eightEvents = () => {
  const [welcome, ceremony, reception] = threeEvents() as [EventRow, EventRow, EventRow];
  const at = (id: string, name: string, startAt: string, endAt = "") =>
    eventRow({
      id,
      name,
      startAt,
      endAt,
      venueName: "The Glasshouse",
      address: "124 Sample Avenue",
    });
  return [
    welcome,
    at("evt_a", "Haldi", "2026-11-14T09:00:00+11:00", "2026-11-14T11:00:00+11:00"),
    at("evt_b", "Baraat", "2026-11-14T13:00:00+11:00"),
    ceremony,
    reception,
    at("evt_c", "Afterparty", "2026-11-14T23:00:00+11:00"),
    at("evt_d", "Farewell brunch", "2026-11-15T10:00:00+11:00", "2026-11-15T13:00:00+11:00"),
    at("evt_e", "Temple visit", "2026-11-15T15:00:00+11:00"),
  ];
};

const COUNTS: Record<string, number[]> = {
  evt_0: [48, 31, 4, 3],
  evt_1: [140, 96, 6, 12],
  evt_2: [152, 104, 9, 14],
  evt_d: [90, 20, 2, 5],
};

const replies = (events: EventRow[]) => ({
  events: events.flatMap(({ id, name }) => {
    const [invited = 0, attending = 0, maybe = 0, declined = 0] = COUNTS[id] ?? [];
    const responded = attending + maybe + declined;
    const counts = { invited, attending, maybe, declined, responded };
    return invited === 0
      ? []
      : [{ id, name, ...counts, noResponse: invited - responded, guests: [] }];
  }),
});

const setTheme = (theme: Theme) => {
  document.documentElement.dataset.theme = theme;
};

let server: ReturnType<typeof createEventServer>;

async function open(
  events: EventRow[],
  [width, height]: readonly [number, number],
  theme: Theme = "light",
  given: Partial<PageOptions> = {},
) {
  server = createEventServer(events);
  routeFetch(authFetch, { rsvps: replies(events) });
  const rest = authFetch.getMockImplementation()!;
  authFetch.mockImplementation((url: string, init?: RequestInit) =>
    /\/(events|changes)(\/|$)/.test(url.split("?")[0]!)
      ? server.authFetch(url, init)
      : rest(url, init),
  );
  await page.viewport(width, height);
  setTheme(theme);
  renderOrganiserPage({ module: "events", sub: "index", ...given });
  await screen.findByRole("heading", { level: 3, name: /^(\d+ events? |Events$)/ });
  await waitFor(() => expect(document.querySelector("[data-replies='waiting']")).toBeNull());
  await settle();
}

async function shoot(name: string, [width]: readonly [number, number], theme: Theme = "light") {
  await settle();
  let layers = -1;
  await waitFor(() => {
    const before = layers;
    layers = document.body.childElementCount;
    expect(layers).toBe(before);
  });
  await pictureViewport(`${SHOTS}/${name}-${width}-${theme}.png`);
  return Math.max(0, document.documentElement.scrollWidth - width);
}

async function openCard(name: string) {
  await userEvent.click(cardButton(name));
  return eventForm();
}

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
  resetViewCaches();
  delete document.documentElement.dataset.theme;
  window.scrollTo(0, 0);
  await commands.emulateMedia({ forcedColors: "none" });
});

const SIZES = [
  [320, 700],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1800, 1000],
] as const;
const PHONE = SIZES[1];
const LAPTOP = SIZES[4];

describe("the Events page, as a reviewer sees it", () => {
  for (const theme of ["light", "dark"] as const) {
    it.each(SIZES)(`three events, at rest and open, at %i by %i in ${theme}`, async (...size) => {
      await open(threeEvents(), size, theme);
      expect(await shoot("list", size, theme)).toBe(0);
      const form = await openCard("Ceremony");
      expect(await shoot("open", size, theme)).toBe(0);
      within(form).getByLabelText("Description").focus();
      expect(await shoot("open-middle", size, theme)).toBe(0);
      within(form).getByLabelText("Note").focus();
      expect(await shoot("open-foot", size, theme)).toBe(0);
    });
  }

  it.each([PHONE, LAPTOP])("the longest names and links, at %i by %i", async (...size) => {
    const long = eventRow({
      id: "evt_1",
      name: LONG,
      venueName: `Hall ${LONG}`,
      address: LINK,
      dressCodeDescription: `${LONG} ${LONG}`,
      dressCodePalette: [{ name: LONG, color: "#9caf88" }],
      mapsUrl: LINK,
      gettingThere: LINK,
    });
    await open([long, eventRow({ id: "evt_2", name: "Reception" })], size);
    expect(await shoot("longest", size)).toBe(0);
    await openCard(LONG);
    expect(await shoot("longest-open", size)).toBe(0);
    cleanup();
    __resetEventsCache();
    resetViewCaches();
    await open([long], size, "light", { canEdit: false, canManage: false });
    await userEvent.click(cardButton(LONG));
    await screen.findByText("Getting there");
    expect(await shoot("longest-viewer", size)).toBe(0);
  });

  it.each([PHONE, LAPTOP])("one event, none, and eight, at %i by %i", async (...size) => {
    for (const [name, events] of [
      ["one", [WELCOME]],
      ["none", []],
      ["eight", eightEvents()],
    ] as const) {
      await open([...events], size);
      expect(await shoot(name, size)).toBe(0);
      cleanup();
      __resetEventsCache();
      resetViewCaches();
    }
  });

  it("eight events two across, at 1800", async () => {
    await open(eightEvents(), SIZES[5]);
    expect(await shoot("eight", SIZES[5])).toBe(0);
  });

  it.each([PHONE, LAPTOP])("what a viewer opens, at %i by %i", async (...size) => {
    await open(threeEvents(), size, "light", { canEdit: false, canManage: false });
    await userEvent.click(cardButton("Ceremony"));
    await screen.findByText("Getting there");
    expect(await shoot("viewer", size)).toBe(0);
  });

  it.each([PHONE, LAPTOP])("words that run right to left, at %i by %i", async (...size) => {
    await open(
      [
        eventRow({
          id: "evt_1",
          name: "حفل الزفاف",
          venueName: "قاعة الورود",
          address: "شارع الورد ١٢",
          description: "ثماني ساعات",
        }),
        eventRow({ id: "evt_2", name: "אירוח", startAt: "2026-11-15T18:00:00+11:00", endAt: "" }),
      ],
      size,
    );
    await openCard("حفل الزفاف");
    expect(await shoot("right-to-left", size)).toBe(0);
  });

  it.each([PHONE, LAPTOP])("colours the system picks, at %i by %i", async (...size) => {
    await commands.emulateMedia({ forcedColors: "active" });
    await open(threeEvents(), size);
    await openCard("Ceremony");
    expect(await shoot("forced-colours", size)).toBe(0);
  });

  it("text the reader has enlarged", async () => {
    await setBrowserText(24);
    await open(threeEvents(), PHONE);
    expect(await shoot("enlarged", PHONE)).toBe(0);
    await openCard("Ceremony");
    expect(await shoot("enlarged-open", PHONE)).toBe(0);
    await setBrowserText(16);
  });

  it.each([PHONE, LAPTOP])("what a form can say, at %i by %i", async (...size) => {
    await open(threeEvents(), size);
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    let form = await eventForm();
    expect(await shoot("new", size)).toBe(0);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await within(form).findByText("Event name is required.");
    expect(await shoot("new-errors", size)).toBe(0);
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));

    server.on.preview = () => json({ error: "State changed", reason: "stale_draft" }, 409);
    form = await openCard("Reception");
    await userEvent.fill(within(form).getByLabelText("Address"), "124 Sample Avenue");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Reload and keep my edits" });
    expect(await shoot("refused", size)).toBe(0);

    server.on.preview = undefined;
    server.state.preview = { invitationRemoves: 152, replyRemoves: 127, budgetLinesLost: 1 };
    await userEvent.click(within(form).getByRole("button", { name: "Delete" }));
    await screen.findByRole("dialog");
    expect(await shoot("delete", size)).toBe(0);
  });

  it.each([PHONE, LAPTOP])("a saved event, and the spreadsheet, at %i by %i", async (...size) => {
    await open(threeEvents(), size);
    const form = await openCard("Reception");
    await userEvent.fill(within(form).getByLabelText("Address"), "124 Sample Avenue");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await screen.findByText("Reception saved");
    expect(await shoot("saved", size)).toBe(0);
    await userEvent.click(screen.getByRole("button", { name: "Spreadsheet" }));
    await screen.findByRole("button", { name: "Back to events" });
    expect(await shoot("spreadsheet", size)).toBe(0);
  });
});

import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

import { ensureRsvpsLoaded, type RsvpEvent } from "../../src/lib/rsvps-store";
import { setBrowserText } from "../test-support/browser-text";
import {
  cardButton,
  cardOf,
  choosePhoto,
  eventForm,
  listed,
  openEventsAt,
  resetEventPage,
  resizeEvents,
} from "../test-support/event-page";
import { createEventServer, eventRow, WEDDING } from "../test-support/event-server";
import { settle } from "../test-support/picture-each";

const LONG = "Unbrokeneventnamethatrunsonandonwithoutasinglebreakinituntilitreachestheeightieth";
const LINK = `https://maps.example.com/shuttle/${"a1b2c3d4".repeat(20)}`;

const replies = (id: string, counts: Partial<RsvpEvent> = {}): RsvpEvent =>
  ({
    id,
    name: id,
    invited: 12_345,
    attending: 9_876,
    declined: 1_234,
    maybe: 567,
    responded: 11_677,
    noResponse: 668,
    guests: [],
    ...counts,
  }) as unknown as RsvpEvent;

const EIGHT = [
  ["evt_1", "Welcome dinner", "2026-11-13T18:00:00+11:00", "2026-11-13T22:00:00+11:00"],
  ["evt_2", "Haldi", "2026-11-14T09:00:00+11:00", "2026-11-14T11:00:00+11:00"],
  ["evt_3", "Baraat", "2026-11-14T13:00:00+11:00", ""],
  ["evt_4", "Ceremony", "2026-11-14T15:00:00+11:00", "2026-11-14T17:00:00+11:00"],
  ["evt_5", "Reception", "2026-11-14T18:00:00+11:00", "2026-11-15T01:00:00+11:00"],
  ["evt_6", "Afterparty", "2026-11-14T23:00:00+11:00", ""],
  ["evt_7", "Farewell brunch", "2026-11-15T10:00:00+11:00", "2026-11-15T13:00:00+11:00"],
  ["evt_8", "Temple visit", "2026-11-15T15:00:00+11:00", ""],
] as const;

const eight = () =>
  EIGHT.map(([id, name, startAt, endAt], sortOrder) =>
    eventRow({
      id,
      name,
      startAt,
      endAt,
      sortOrder,
      venueName: "The Glasshouse",
      address: "124 Sample Avenue, Exampleville NSW 2001",
    }),
  );

let server: ReturnType<typeof createEventServer>;

beforeEach(async () => {
  server = createEventServer(eight());
  await ensureRsvpsLoaded(WEDDING, async () => ({
    events: EIGHT.map(([id]) => replies(id)),
    withBadges: false,
  }));
});

afterEach(async () => {
  cleanup();
  resetEventPage();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ forcedColors: "none" });
});

const box = (el: Element) => el.getBoundingClientRect();
const REM = 16;

const spilling = () => {
  const panel = screen.getByTestId("panel");
  const edge = box(panel);
  const past = ({ left, right }: DOMRect) => left < edge.left - 1 || right > edge.right + 1;
  const wordsOf = (el: Element) => {
    if (el.childElementCount > 0 || getComputedStyle(el).overflowX !== "visible") return [];
    const words = document.createRange();
    words.selectNodeContents(el);
    return [...words.getClientRects()];
  };
  return [
    ...panel.querySelectorAll<HTMLElement>("li, h3, h4, p, span, input, select, button, a, dd"),
  ]
    .filter((el) => el.checkVisibility() && !el.closest(".sr-only"))
    .filter((el) => [box(el), ...wordsOf(el)].some(past))
    .map((el) => el.outerHTML.slice(0, 90));
};

describe("the page at every width", () => {
  it.each([320, 390, 768, 1024, 1280, 1800])(
    "holds the longest names and links, with an event open, at %ipx",
    async (width) => {
      server.state.events = [
        eventRow({
          id: "evt_1",
          name: LONG,
          venueName: `Hall ${LONG}`,
          address: LINK,
          description: `Shuttle times: ${LINK}`,
          gettingThere: `Shuttle from the station: ${LINK}`,
          dressCodeDescription: `${LONG} ${LONG}`,
          dressCodePalette: [{ name: LONG, color: "#9caf88" }],
          mapsUrl: LINK,
          runOfShow: [{ time: "16:00", label: LONG }],
        }),
        eventRow({ id: "evt_2", name: "Reception", address: LINK }),
      ];
      await openEventsAt(server, width, 900);
      expect(spilling()).toEqual([]);
      await userEvent.click(cardButton(LONG));
      await eventForm();
      await settle();
      expect(spilling()).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      expect(screen.queryByRole("complementary") !== null).toBe(width >= 768);
    },
  );

  it.each([390, 1280])("keeps a long link inside what a viewer reads, at %ipx", async (width) => {
    server.state.events = [
      eventRow({
        id: "evt_1",
        name: "Kitchen Tea",
        description: `Shuttle times: ${LINK}`,
        gettingThere: `Shuttle from the station: ${LINK}`,
        guestPolicyNote: `Ask first: ${LINK}`,
        mapsUrl: LINK,
      }),
    ];
    await openEventsAt(server, width, 900, { canEdit: false, canManage: false });
    await userEvent.click(cardButton("Kitchen Tea"));
    await screen.findByText("Getting there");
    await settle();
    expect(spilling()).toEqual([]);
    for (const words of document.querySelectorAll("dd")) {
      expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth + 1);
    }
  });

  it.each([768, 1024, 1280, 1800])("holds no card wider than 52rem, at %ipx", async (width) => {
    await openEventsAt(server, width, 900);
    for (const [, name] of EIGHT) {
      expect(box(cardOf(name)).width).toBeLessThanOrEqual(52 * REM + 0.5);
    }
  });

  it("opens the form under its card at the field asked for, in view once it has grown", async () => {
    await openEventsAt(server, 390, 700);
    await userEvent.click(screen.getByRole("button", { name: "Add a photo for Farewell brunch" }));
    const form = await eventForm();
    await vi.waitFor(() => {
      const input = within(form).getByLabelText("Event photo");
      const foot = box(form.querySelector("[data-event-foot]")!);
      expect(document.activeElement).toBe(input);
      expect(box(input).bottom).toBeLessThanOrEqual(foot.top);
      expect(box(input).top).toBeGreaterThanOrEqual(0);
      expect(box(form.closest("[data-event]")!).height).toBeGreaterThan(box(form).height);
    });
  });

  it.each([320, 390, 800, 1280])("keeps every control inside the form, at %ipx", async (width) => {
    server.state.events = [
      eventRow({
        id: "evt_1",
        name: "Ceremony",
        dressCodePalette: [
          { name: "Sage", color: "#9caf88" },
          { name: "Blush", color: "#e8b4b8" },
        ],
        childrenPolicy: "adults_only",
        runOfShow: [{ time: "16:00", label: "Vows" }],
      }),
    ];
    await openEventsAt(server, width, 900);
    await userEvent.click(cardButton("Ceremony"));
    const form = await eventForm();
    await settle();
    const fields = form.querySelector("[data-event-fields]")!;
    const edge = box(fields);
    const past = [...fields.querySelectorAll<HTMLElement>("input, select, textarea, button")]
      .filter((el) => el.checkVisibility() && !el.closest(".sr-only"))
      .filter((el) => box(el).right > edge.right + 1 || box(el).left < edge.left - 1)
      .map((el) => el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 90));
    expect(past).toEqual([]);
    const children = box(within(form).getByLabelText("Children"));
    const plusOnes = box(within(form).getByLabelText("Plus-ones"));
    expect(children.right < plusOnes.left || children.bottom < plusOnes.top).toBe(true);
    expect(within(form).queryByText("Use default")).toBeNull();
    const [save, remove] = ["Save", "Delete"].map((name) =>
      box(within(form).getByRole("button", { name })),
    );
    expect(remove!.top).toBe(save!.top);
  });

  it("puts the cards two across, in order, where there is room", async () => {
    await openEventsAt(server, 1800, 900);
    const [first, second, third] = ["Welcome dinner", "Haldi", "Baraat"].map((n) => box(cardOf(n)));
    expect(second!.top).toBe(first!.top);
    expect(second!.left).toBeGreaterThan(first!.right);
    expect(third!.top).toBeGreaterThan(first!.bottom);
    expect(listed()).toEqual(EIGHT.map(([, name]) => name));
    expect(cardOf("Farewell brunch").textContent).toContain("Sunday 15 November");
  });

  it.each([320, 390, 1280])("gives every press 24px each way, at %ipx", async (width) => {
    await openEventsAt(server, width, 900);
    await userEvent.click(cardButton("Ceremony"));
    await eventForm();
    await settle();
    const small = [
      ...screen.getByTestId("panel").querySelectorAll<HTMLElement>("button, a, select"),
    ]
      .filter((el) => el.checkVisibility() && el.dataset.pick === undefined && box(el).width > 1)
      .filter((el) => {
        const reach = getComputedStyle(el, "::after");
        const grown = reach.position === "absolute" ? parseFloat(reach.height) || 0 : 0;
        return box(el).width < 24 || Math.max(box(el).height, grown) < 24;
      })
      .map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(small).toEqual([]);
  });

  it("opens a card from anywhere on it, and leaves its links to themselves", async () => {
    const onOpen = vi.fn();
    await openEventsAt(server, 1280, 900, { replies: () => ({ href: "#replies", onOpen }) });
    await userEvent.click(screen.getByRole("link", { name: "Replies for Haldi" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Name")).toBeNull();
    const card = cardOf("Haldi");
    const { left, bottom } = box(card);
    const [x, y] = [left + box(card).width / 2, bottom - 4];
    expect(document.elementFromPoint(x, y)).toBe(cardButton("Haldi"));
  });
});

describe("the page changing width with a form half filled", () => {
  it.each([
    ["from beside the list to under its card", 1100, 700],
    ["from under its card to beside the list", 700, 1100],
  ])("moves the form with its words, cursor and chosen photo, %s", async (_, from, to) => {
    await openEventsAt(server, from, 900);
    await userEvent.click(cardButton("Ceremony"));
    const form = await eventForm();
    choosePhoto();
    await waitFor(() => expect(form.querySelector("img")).not.toBeNull());
    const picture = form.querySelector("img")!.src;
    const address = within(form).getByLabelText<HTMLInputElement>("Address");
    await userEvent.fill(address, "12 Chapel Street");
    address.setSelectionRange(3, 9);

    await resizeEvents(to, 900);
    expect(screen.queryByRole("complementary") !== null).toBe(to >= 768);
    expect(form.isConnected).toBe(true);
    expect(cardOf("Ceremony").contains(form)).toBe(to < 768);
    expect(document.activeElement).toBe(address);
    expect([address.value, address.selectionStart, address.selectionEnd]).toEqual([
      "12 Chapel Street",
      3,
      9,
    ]);
    expect(form.querySelector("img")!.src).toBe(picture);
    expect(server.photos()).toEqual([]);
  });
});

describe("words that run right to left", () => {
  it.each([390, 1280])("start where their script does, at %ipx", async (width) => {
    server.state.events = [
      eventRow({
        id: "evt_1",
        name: "حفل الزفاف",
        venueName: "قاعة الورود",
        address: "شارع الورد ١٢",
        description: "ثماني ساعات",
      }),
      eventRow({ id: "evt_2", name: "אירוח", startAt: "2026-11-15T18:00:00+11:00", endAt: "" }),
    ];
    await openEventsAt(server, width, 900);
    expect(getComputedStyle(cardButton("حفل الزفاف")).direction).toBe("rtl");
    expect(box(cardButton("حفل الزفاف")).left).toBeLessThan(
      box(cardOf("حفل الزفاف")).left + box(cardOf("حفل الزفاف")).width / 2,
    );
    await userEvent.click(cardButton("حفل الزفاف"));
    const form = await eventForm();
    expect(getComputedStyle(within(form).getByLabelText("Venue")).direction).toBe("rtl");
    expect(spilling()).toEqual([]);
  });
});

describe("colours the system picks", () => {
  it("keep the cards apart, and the reply bar's parts and names", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await openEventsAt(server, 1280, 900);
    const edge = getComputedStyle(cardOf("Ceremony"));
    expect(edge.borderLeftStyle).toBe("solid");
    expect(edge.borderLeftColor).not.toBe(edge.backgroundColor);
    expect(within(cardOf("Ceremony")).getByText("9876")).toBeVisible();
    const bar = cardOf("Ceremony").querySelector("[data-replies='counted'] [data-part]")!;
    expect(getComputedStyle(bar).forcedColorAdjust).toBe("none");
  });
});

describe("text the reader has enlarged", () => {
  afterEach(() => setBrowserText(16));

  it.each([
    [390, 20],
    [390, 24],
    [390, 32],
    [320, 32],
  ])("keeps every word on a screen of %ipx with letters of %ipx", async (width, text) => {
    await setBrowserText(text);
    await openEventsAt(server, width, 900);
    expect(spilling()).toEqual([]);
    await userEvent.click(cardButton("Ceremony"));
    const form = await eventForm();
    await settle();
    expect(spilling()).toEqual([]);
    const fields = form.querySelector("[data-event-fields]")!;
    expect(fields.scrollWidth).toBeLessThanOrEqual(fields.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});

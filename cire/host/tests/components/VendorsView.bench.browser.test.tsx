import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import VendorsView from "../../src/components/VendorsView";
import { __resetBookings } from "../../src/lib/booking";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { setBrowserText } from "../test-support/browser-text";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";
import {
  createVendorBudgetServer,
  lineRow,
  paymentRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";

const SHOTS = "../../../../e2e-artifacts/cire-host/vendors";
const LONG = "Unbrokenvendornamethatrunsonandonwithoutasinglebreakinituntilitreachestheeighty";
const VAST = 9_000_000_000_000;

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const at = (
  id: string,
  name: string,
  category: string,
  status: VendorRow["status"],
  quotedMinor: number | null,
  more: Partial<VendorRow> = {},
) => vendorRow({ id, name, category, status, quotedMinor, ...more });

beforeEach(() => {
  __resetBookings();
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [
    at("luna", "Luna Photo", "photography", "quoted", 480_000, {
      notes: "Eight hours, two shooters. Album is extra.",
      email: "hello@lunaphoto.example",
      phone: "0400 123 456",
      contactName: "Luna Reyes",
    }),
    at("sol", "Sol Studio", "photography", "contacted", 300_000),
    at("ada", "Ada Films of the Lower Mountains", "photography", "contacted", null),
    at("snap", "Snap Happy", "photography", "declined", 700_000),
    at("bower", "Bower & Bloom", "florals", "researching", null),
    at("hall", "Rosewood Hall", "venue", "booked", 900_000),
    at("barn", "Oak Barn", "venue", "quoted", 800_000),
  ];
  server.state.items = [
    lineRow({ id: "photo", category: "photography", quotedMinor: null, estimateMinor: 400_000 }),
    lineRow({ id: "cars", category: "transport", quotedMinor: null, estimateMinor: 60_000 }),
    lineRow({ id: "hall", category: "venue", vendorId: "hall", quotedMinor: 900_000 }),
  ];
  server.state.payments = [
    paymentRow({ id: "due", budgetItemId: "hall", amountMinor: 400_000, dueAt: "2020-02-10" }),
  ];
});

afterEach(async () => {
  resetToasts();
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ forcedColors: "none" });
});

const WIDE = 1100;
const NARROW = 700;

const twoFrames = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

const [panelWidth, setPanelWidth] = createSignal(WIDE);

async function resize(width: number) {
  setPanelWidth(width);
  await page.viewport(width, 900);
  await twoFrames();
  await twoFrames();
}

async function show(width: number, first = "Luna Photo", currency = "AUD", canEdit = true) {
  await resize(width);
  render(() => (
    <div class="bg-bg" style={{ width: `${panelWidth()}px` }}>
      <PanelShell>
        <VendorsView
          weddingId={WEDDING}
          currency={currency}
          canEdit={canEdit}
          browse={{ href: "#browse", onOpen: () => {} }}
        />
      </PanelShell>
      <Toaster position="bottom-right" topLayer />
    </div>
  ));
  await screen.findByRole("button", { name: first });
  await twoFrames();
}

const nameOf = (name: string) => screen.getByRole("button", { name });
const tile = (name: string) => nameOf(name).closest("li")!;
const toBook = () => screen.getByTestId("vendors-open");
const booked = () => screen.getByTestId("vendors-booked");
const details = () => screen.getByTestId("vendor-details");
const status = (name: string) => screen.getByLabelText<HTMLSelectElement>(`Status for ${name}`);
const phone = () => screen.getByLabelText<HTMLInputElement>(/^Phone/);
const openEdit = async (name: string) => {
  await userEvent.click(nameOf(name));
  await userEvent.click(screen.getByRole("button", { name: `Edit ${name}` }));
  await settle();
};
const box = (el: Element) => el.getBoundingClientRect();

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
    ...panel.querySelectorAll<HTMLElement>("li, h3, h4, h5, p, span, input, select, button, a"),
  ]
    .filter((el) => el.checkVisibility() && !el.closest(".sr-only"))
    .filter((el) => [box(el), ...wordsOf(el)].some(past))
    .map((el) => el.outerHTML.slice(0, 90));
};

describe("the page at every width", () => {
  for (const width of [320, 390, 768, 1024, 1280, 1800]) {
    it.each(["light", "dark"] as const)(
      `holds the longest names and amounts at ${width}px, in %s`,
      async (theme) => {
        document.documentElement.dataset.theme = theme;
        const [luna, sol, ada, , bower, hall] = server.state.vendors;
        Object.assign(luna!, { name: LONG, quotedMinor: VAST, email: `${LONG}@example.com` });
        Object.assign(sol!, { quotedMinor: VAST - 1, notes: LONG.repeat(3) });
        Object.assign(ada!, { name: `Ada ${LONG}` });
        Object.assign(bower!, { quotedMinor: VAST });
        Object.assign(hall!, { name: `Hall ${LONG}` });
        for (const line of server.state.items) line.quotedMinor = VAST;
        for (const payment of server.state.payments) payment.amountMinor = VAST;
        await show(width, LONG);
        await userEvent.click(nameOf(LONG));
        await settle();

        expect(screen.getByTestId("panel").scrollWidth).toBeLessThanOrEqual(width);
        expect(spilling()).toEqual([]);
        for (const name of [LONG, "Sol Studio", "Bower & Bloom"]) {
          const edge = box(tile(name));
          const book = box(screen.getByRole("button", { name: `Book ${name}` }));
          expect([book.left >= edge.left, book.right <= edge.right]).toEqual([true, true]);
          expect(book.bottom).toBeLessThanOrEqual(edge.bottom);
        }
        expect(screen.queryByRole("complementary") !== null).toBe(width >= 768);
        await pictureViewport(`${SHOTS}/longest-${width}-${theme}.png`);
      },
    );
  }

  it.each([390, 1280, 1800])(
    "puts candidates for one service beside each other, at %ipx",
    async (width) => {
      await show(width);
      const [sol, luna] = [box(tile("Sol Studio")), box(tile("Luna Photo"))];
      expect(luna.left).toBeGreaterThanOrEqual(sol.right - 1);
      expect(luna.top).toBe(sol.top);
      await pictureViewport(`${SHOTS}/rest-${width}.png`);
    },
  );

  it.each([320, 390, 768, 1024, 1280, 1800])(
    "keeps the add form's fields apart, and in line where they share a row, at %ipx",
    async (width) => {
      await show(width);
      await userEvent.click(screen.getByRole("button", { name: "Add vendor" }));
      await settle();
      const service = screen.getByLabelText("Service");
      const [left, right] = [box(service), box(screen.getByLabelText(/^Quote/))];
      const under = right.top >= left.bottom;
      const beside = right.left >= left.right && right.top === left.top;
      expect([under, beside]).toContain(true);
      expect(left.right).toBeLessThanOrEqual(box(service.closest("form")!).right);
      expect(spilling()).toEqual([]);
      await pictureViewport(`${SHOTS}/add-${width}.png`);
    },
  );

  it.each([
    [1280, "under"],
    [1800, "beside"],
  ])("puts the booked services %s to book ones at %ipx", async (width, place) => {
    await show(width as number);
    const [open, done] = [box(toBook()), box(booked())];
    expect(place === "beside" ? done.left >= open.right : done.top >= open.bottom).toBe(true);
  });
});

describe("the services", () => {
  it("stand to book first and then booked, each under its name", async () => {
    await show(WIDE);
    const services = (list: HTMLElement) =>
      within(list)
        .getAllByRole("heading", { level: 4 })
        .map((el) => el.textContent);
    expect(services(toBook())).toEqual(["Photography", "Florals", "Transport"]);
    expect(services(booked())).toEqual(["Venue"]);
    expect(within(toBook()).getByText("A$600 set aside in your budget")).toBeVisible();
  });
});

describe("the page changing width with a vendor's edit half typed", () => {
  it.each([
    ["from beside the lists to under the tiles", WIDE, NARROW],
    ["from under the tiles to beside the lists", NARROW, WIDE],
  ])("keeps the words and the place in them, %s", async (_, from, to) => {
    await show(from);
    await openEdit("Luna Photo");
    await userEvent.fill(phone(), "0400 999 999");
    phone().setSelectionRange(2, 5);
    await resize(to);
    expect(toBook().contains(details())).toBe(to === NARROW);
    expect(document.activeElement).toBe(phone());
    expect([phone().value, phone().selectionStart, phone().selectionEnd]).toEqual([
      "0400 999 999",
      2,
      5,
    ]);
    expect(server.writes()).toEqual([]);
  });

  it("follows a vendor whose place has changed since", async () => {
    await show(WIDE);
    await openEdit("Luna Photo");
    await userEvent.selectOptions(status("Luna Photo"), "Declined");
    await userEvent.fill(phone(), "0400 999 999");
    await resize(NARROW);
    expect(nameOf("Luna Photo")).toBeVisible();
    expect(toBook().contains(details())).toBe(true);
    expect(document.activeElement).toBe(phone());
    expect(phone().value).toBe("0400 999 999");
  });
});

describe("a status that moves the vendor", () => {
  const fold = () => within(toBook()).getByRole("button", { name: /^Declined/ });

  it("moves them once they are closed, where the details stand in the lists", async () => {
    await show(NARROW);
    await openEdit("Luna Photo");
    await userEvent.fill(phone(), "0400 999 999");
    const place = tile("Luna Photo");
    await userEvent.selectOptions(status("Luna Photo"), "Declined");
    await waitFor(() => expect(server.writes()).toHaveLength(1));
    await twoFrames();
    expect(tile("Luna Photo")).toBe(place);
    expect(phone().value).toBe("0400 999 999");
    expect(document.activeElement).toBe(phone());

    await userEvent.click(nameOf("Luna Photo"));
    await settle();
    expect(fold()).toHaveAttribute("aria-expanded", "true");
    expect(tile("Luna Photo")).not.toBe(place);
    expect(nameOf("Luna Photo")).toBeVisible();
    expect(document.activeElement).toBe(nameOf("Luna Photo"));
  });

  it("moves them at once beside the lists, with the details left as they were", async () => {
    await show(WIDE);
    await openEdit("Luna Photo");
    await userEvent.fill(phone(), "0400 999 999");
    await userEvent.selectOptions(status("Luna Photo"), "Declined");
    await waitFor(() => expect(fold().textContent).toContain("Luna Photo, Snap Happy"));
    expect(phone().value).toBe("0400 999 999");
    expect(document.activeElement).toBe(phone());
  });
});

describe("what a booking says", () => {
  it.each([320, 1280])(
    "holds the longest name and its Undo on the screen, at %ipx",
    async (width) => {
      server.state.vendors[0]!.name = LONG;
      await show(width, LONG);
      await userEvent.click(screen.getByRole("button", { name: `Book ${LONG}` }));
      const said = (await screen.findByText(/^Booked Unbroken/)).closest<HTMLElement>(".ui-toast")!;
      await settle();
      const undo = box(within(said).getByRole("button", { name: `Undo booking ${LONG}` }));
      const edge = box(said);
      expect(edge.left).toBeGreaterThanOrEqual(0);
      expect(edge.right).toBeLessThanOrEqual(width);
      expect(undo.right).toBeLessThanOrEqual(edge.right);
      expect(document.activeElement).toBe(nameOf(LONG));
      expect(booked().contains(nameOf(LONG))).toBe(true);
      await pictureViewport(`${SHOTS}/booked-${width}.png`);
    },
  );
});

describe("words that run right to left", () => {
  it("start each name where its script does, and leave the tile's order alone", async () => {
    const [luna, , , , , hall] = server.state.vendors;
    Object.assign(luna!, { name: "صور لونا", notes: "ثماني ساعات، مصوران." });
    Object.assign(hall!, { name: "אולם הוורדים" });
    await show(390, "صور لونا");
    await userEvent.click(nameOf("صور لونا"));
    await settle();
    const photo = tile("صور لونا");
    expect(getComputedStyle(nameOf("صور لونا")).direction).toBe("rtl");
    expect(box(screen.getByRole("button", { name: "Book صور لونا" })).left).toBeLessThan(
      box(photo).left + 24,
    );
    expect(spilling()).toEqual([]);
    await pictureViewport(`${SHOTS}/right-to-left-390.png`);
  });
});

describe("colours the system picks", () => {
  it("keep the tiles apart, and name the vendor that is open", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await show(NARROW);
    await userEvent.click(nameOf("Luna Photo"));
    await settle();
    const edge = getComputedStyle(tile("Luna Photo"));
    expect(edge.borderLeftStyle).toBe("solid");
    expect(edge.borderLeftColor).not.toBe(edge.backgroundColor);
    expect(within(toBook()).getByRole("heading", { level: 5, name: "Luna Photo" })).toBeVisible();
    await pictureViewport(`${SHOTS}/forced-colours-700.png`);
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
    server.state.vendors.push(at("fern", "Fern Garden", "venue", "declined", 700_000));
    await setBrowserText(text);
    await show(width);
    const fold = within(toBook()).getByRole("button", { name: /^Declined/ });
    expect(fold.scrollWidth).toBeLessThanOrEqual(fold.clientWidth);
    expect(box(fold.lastElementChild!).right).toBeLessThanOrEqual(box(fold).right - text);
    await userEvent.click(fold);
    await settle();
    expect(spilling()).toEqual([]);
    for (const name of ["Rosewood Hall", "Snap Happy", "Luna Photo"])
      expect(box(nameOf(name).parentElement!).width).toBeGreaterThan(text * 6);
    await pictureViewport(`${SHOTS}/text-${text}-${width}.png`);

    for (const name of ["Luna Photo", "Rosewood Hall"]) {
      await userEvent.click(nameOf(name));
      await settle();
      expect(spilling()).toEqual([]);
      details().scrollIntoView({ block: "start" });
      await pictureViewport(`${SHOTS}/text-${text}-${width}-${name.split(" ")[0]}.png`);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});

describe("what comes up next, where its column is narrowest", () => {
  it.each([768, 1024])("keeps each name whole beside a large amount, at %ipx", async (width) => {
    server.state.payments = [1, 2, 3, 4].map((n) =>
      paymentRow({
        id: `due_${n}`,
        budgetItemId: "hall",
        label: "Second instalment of the hire",
        amountMinor: 88_888_800,
        dueAt: `2020-02-1${n}`,
      }),
    );
    await show(width);
    const names = within(screen.getByRole("complementary")).getAllByText("Rosewood Hall");
    expect(names).toHaveLength(4);
    for (const name of names) expect(box(name).width).toBeGreaterThanOrEqual(128);
    expect(spilling()).toEqual([]);
    await pictureViewport(`${SHOTS}/coming-up-${width}.png`);
  });
});

describe("what comes up next", () => {
  const side = () => within(screen.getByRole("complementary"));
  const rowsUnder = (title: string) => {
    const part = side().getByRole("heading", { name: title });
    return [...part.closest("section")!.querySelectorAll("li")].map((row) => row.textContent);
  };

  beforeEach(() => {
    server.state.vendors.push(at("band", "The Lowtides", "music_entertainment", "booked", 90_000));
    server.state.items.push(
      lineRow({ id: "band", category: "music_entertainment", vendorId: "band" }),
    );
    server.state.payments = [
      ["sixth", "hall", 600_000, "2090-06-01"],
      ["third", "band", 300_000, "2090-03-01"],
      ["first", "hall", 100_000, "2090-01-01"],
      ["nobody's", "cars", 150_000, "2090-01-15"],
      ["fourth", "hall", 400_000, "2090-04-01"],
      ["second", "band", 200_000, "2090-02-01"],
    ].map(([label, budgetItemId, amountMinor, dueAt]) =>
      paymentRow({ id: label, label, budgetItemId, amountMinor, dueAt } as Parameters<
        typeof paymentRow
      >[0]),
    );
  });

  it("names the next four payments to vendors, soonest first, and who has yet to quote", async () => {
    await show(WIDE);
    expect(rowsUnder("Payments to vendors")).toEqual([
      expect.stringMatching(/^Rosewood Hall.*first.*A?\$1,000/),
      expect.stringMatching(/^The Lowtides.*second.*A?\$2,000/),
      expect.stringMatching(/^The Lowtides.*third.*A?\$3,000/),
      expect.stringMatching(/^Rosewood Hall.*fourth.*A?\$4,000/),
    ]);
    expect(rowsUnder("Waiting for a quote")).toEqual([
      expect.stringContaining("Ada Films of the Lower Mountains"),
    ]);
    expect(side().getByRole("button")).toHaveAccessibleName(
      "Add quote from Ada Films of the Lower Mountains",
    );
  });

  it("gives a viewer the same rows, and no control", async () => {
    await show(WIDE, "Luna Photo", "AUD", false);
    expect(rowsUnder("Payments to vendors")).toHaveLength(4);
    expect(rowsUnder("Waiting for a quote")).toHaveLength(1);
    expect(side().queryByRole("button")).not.toBeInTheDocument();
  });

  it("comes back, with focus on the heading, when the open vendor is deleted elsewhere", async () => {
    await show(WIDE);
    await userEvent.click(nameOf("Luna Photo"));
    status("Luna Photo").focus();
    setCachedVendors(
      WEDDING,
      server.state.vendors.filter(({ id }) => id !== "luna"),
    );
    await waitFor(() => expect(side().getByText("Coming up")).toBeVisible());
    expect(screen.getByRole("heading", { name: /services booked/ })).toHaveFocus();
  });
});

describe("a page with parts missing", () => {
  it.each([390, 1280])("leaves a viewer no empty band, at %ipx", async (width) => {
    server.state.vendors.push(at("cake", "Tier Two", "cake", "declined", 60_000));
    await show(width, "Luna Photo", "AUD", false);
    const fold = within(toBook())
      .getAllByRole("button", { name: /^Declined/ })
      .find((el) => el.textContent.includes("Tier Two"))!;
    const beside = fold.closest(".bench-group")!.lastElementChild!;
    expect(box(fold).top - box(beside).top).toBeLessThanOrEqual(1);
    await pictureViewport(`${SHOTS}/viewer-${width}.png`);
  });

  it.each(["light", "dark"] as const)(
    "says the budget is missing and lists the vendors, in %s",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      server.refuse("GET /budget", 500);
      await show(390);
      await screen.findByText(/Couldn't load your budget/);
      expect(nameOf("Rosewood Hall").parentElement!.textContent).toBe("Rosewood Hall");
      expect(spilling()).toEqual([]);
      await pictureViewport(`${SHOTS}/no-budget-390-${theme}.png`);
    },
  );
});

describe("a booking still out", () => {
  it.each([320, 1280])("holds its wider button in its place, at %ipx", async (width) => {
    await show(width);
    await userEvent.click(within(booked()).getByRole("button", { name: /^Others/ }));
    await settle();
    for (const [name, id] of [
      ["Luna Photo", "luna"],
      ["Oak Barn", "barn"],
    ] as const) {
      server.hold(`POST /vendors/${id}/book`);
      const lines = box(nameOf(name)).height;
      await userEvent.click(screen.getByRole("button", { name: `Book ${name}` }));
      const out = box(await screen.findByRole("button", { name: `Booking… ${name}` }));
      const row = box(tile(name));
      expect([out.left >= row.left, out.right <= row.right]).toEqual([true, true]);
      expect(box(nameOf(name)).height).toBe(lines);
    }
    expect(spilling()).toEqual([]);
    await pictureViewport(`${SHOTS}/booking-${width}.png`);
  });
});

describe("many candidates, with names of every kind", () => {
  it.each([390, 1024, 1800])("wrap in rows of equal tiles, at %ipx", async (width) => {
    const names = ["Q", "山田写真館と花の庭", "📷✨", "Joy & Pip Gypsy Grey", "Ed", "Flo", "Gus"];
    server.state.vendors.push(
      ...names.map((name, i) => at(`v${i}`, name, "photography", "quoted", 500_000 + i)),
    );
    await show(width);
    const row = names.concat("Luna Photo", "Sol Studio").map((name) => box(tile(name)));
    expect(spilling()).toEqual([]);
    for (const { left, right, width: wide } of row) {
      expect(wide).toBeGreaterThanOrEqual(175);
      expect([left >= 0, right <= width]).toEqual([true, true]);
    }
    await userEvent.click(nameOf("Joy & Pip Gypsy Grey"));
    await settle();
    await pictureViewport(`${SHOTS}/many-${width}.png`);
  });

  it.each(["none", "active"] as const)(
    "draw all four sides of the outline round the one in focus, with forced colours %s",
    async (forcedColors) => {
      await commands.emulateMedia({ forcedColors });
      await show(390);
      for (const name of ["Sol Studio", "Luna Photo", "Ada Films of the Lower Mountains"]) {
        nameOf(name).focus();
        await userEvent.keyboard("{Shift}");
        const ring = getComputedStyle(nameOf(name), "::after");
        expect([ring.outlineStyle, ring.outlineWidth, ring.outlineOffset]).toEqual([
          "solid",
          "2px",
          "-2px",
        ]);
        await pictureViewport(`${SHOTS}/focus-${forcedColors}-${name.split(" ")[0]}.png`);
      }
    },
  );
});

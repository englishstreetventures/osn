import { resetToasts } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { formatMinor } from "../../src/lib/money";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { chosenDay, dateButton, pickDay } from "../test-support/date-picker";
import { PanelShell } from "../test-support/panel-shell";
import {
  createVendorBudgetServer,
  lineRow,
  paymentRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: async (url: string, init?: RequestInit) => {
      const res = await server.authFetch(url, init);
      if (!url.endsWith("/budget")) return res;
      return new Response(JSON.stringify({ ...(await res.json()), events: EVENTS }), res);
    },
  }),
}));

const EVENTS = [
  { id: "evt_ceremony", name: "Ceremony" },
  { id: "evt_reception", name: "Reception" },
];

const ITEMS: [id: string, category: string, name: string][] = [
  ["hall", "venue", "Hall hire"],
  ["chapel", "venue", "Chapel and its garden, morning until two in the afternoon"],
  ["food", "catering", "Three courses for eighty"],
  ["photos", "photography", "Photographer"],
  ["film", "videography", "Film"],
  ["flowers", "florals", "Flowers"],
  ["band", "music_entertainment", "Band"],
  ["cake", "cake", "Cake"],
];

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [
    vendorRow({ id: "ven_hall", name: "The Hall", category: "venue" }),
    vendorRow({ id: "ven_barn", name: "The Barn", category: "venue" }),
  ];
  server.state.budgetTotalMinor = 4_000_000;
  server.state.items = ITEMS.map(([id, category, name], sortOrder) =>
    lineRow({ id, category, name, sortOrder, quotedMinor: null, estimateMinor: 200_000 }),
  );
  server.state.payments = [
    paymentRow({ id: "late", budgetItemId: "hall", label: "Deposit", dueAt: "2020-01-10" }),
    paymentRow({ id: "next", budgetItemId: "hall", label: "Balance", dueAt: "2020-02-10" }),
  ];
});

afterEach(async () => {
  resetToasts();
  cleanup();
  document.documentElement.style.removeProperty("font-size");
  await commands.emulateMedia({ forcedColors: "none" });
});

const WIDE = 900;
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

async function show(width: number, canEdit = true) {
  await resize(width);
  render(() => (
    <div style={{ width: `${panelWidth()}px` }}>
      <PanelShell>
        <BudgetView weddingId={WEDDING} canEdit={canEdit} canManage={canEdit} vendorsOpen />
      </PanelShell>
    </div>
  ));
  await screen.findByRole("button", { name: "Hall hire" });
  await twoFrames();
}

const row = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const inRow = () => row("Hall hire").closest("li")!.contains(field("Final price"));
const focusedName = () =>
  (document.activeElement as HTMLInputElement | null)?.labels?.[0]?.textContent;
const patches = () =>
  server.sent
    .filter((s) => s.method === "PATCH" && s.path === "/budget/items/hall")
    .map((s) => s.body);

const both = [
  ["from beside the list to under the row", WIDE, NARROW],
  ["from under the row to beside the list", NARROW, WIDE],
] as const;

describe.each(both)("the page changing width, %s", (_, from, to) => {
  const start = async () => {
    await show(from);
    await userEvent.click(row("Hall hire"));
    expect(inRow()).toBe(from === NARROW);
  };
  const cross = async () => {
    await resize(to);
    expect(inRow()).toBe(to === NARROW);
  };

  it("sends no half-typed amount, and the whole one once the field is left", async () => {
    await start();
    await userEvent.click(field("Final price"));
    await userEvent.keyboard("12");
    await cross();
    expect(patches()).toEqual([]);
    expect(focusedName()).toBe("Final price");
    await userEvent.keyboard("000");
    expect(field("Final price").value).toBe("12000");
    await userEvent.click(field("Notes"));
    await waitFor(() => expect(patches()).toEqual([{ actualMinor: 1_200_000 }]));
  });

  it("saves an amount left as it was at the change, once the field is left", async () => {
    await start();
    await userEvent.click(field("Final price"));
    await userEvent.keyboard("950");
    await cross();
    await userEvent.click(field("Notes"));
    await waitFor(() => expect(patches()).toEqual([{ actualMinor: 95_000 }]));
  });

  it("keeps the notes and the place in them", async () => {
    await start();
    await userEvent.click(field("Notes"));
    await userEvent.keyboard("Ask the hall");
    field("Notes").setSelectionRange(4, 7);
    await cross();
    const notes = field("Notes");
    expect(document.activeElement).toBe(notes);
    expect([notes.value, notes.selectionStart, notes.selectionEnd]).toEqual(["Ask the hall", 4, 7]);
  });

  it("keeps a half-filled payment, its date in hand", async () => {
    await start();
    await userEvent.fill(field("Payment"), "Bond");
    await userEvent.fill(field("Amount"), "350.50");
    pickDay(dateButton("Due"), "2027-05-01");
    await cross();
    expect(document.activeElement).toBe(dateButton("Due"));
    expect([field("Payment").value, field("Amount").value, chosenDay(dateButton("Due"))]).toEqual([
      "Bond",
      "350.50",
      "2027-05-01",
    ]);
  });

  it("keeps a vendor chosen and not saved", async () => {
    await start();
    await waitFor(() => expect(field("Vendor")).toBeInstanceOf(HTMLSelectElement));
    await userEvent.selectOptions(field("Vendor"), "The Barn");
    await cross();
    expect(field("Vendor").value).toBe("ven_barn");
    expect(server.writes()).toEqual([]);
  });

  it("keeps the events ticked for a price per head", async () => {
    await start();
    await userEvent.click(screen.getByRole("button", { name: /per head/i }));
    await userEvent.fill(screen.getByLabelText(/^Price per head/), "140");
    await userEvent.click(screen.getByLabelText("Only these events"));
    await userEvent.click(screen.getByLabelText("Reception"));
    await cross();
    expect(screen.getByLabelText<HTMLInputElement>(/^Price per head/).value).toBe("140");
    expect(field("Reception").checked).toBe(true);
    expect(field("Ceremony").checked).toBe(false);
  });

  it("keeps focus on a payment's button", async () => {
    await show(from);
    const button = () => screen.getByRole("button", { name: /^Mark paid: Balance/ });
    button().focus();
    await crossDue(to);
    expect(document.activeElement).toBe(button());
  });

  it("leaves focus alone when it is in neither place", async () => {
    await start();
    row("Cake").focus();
    await cross();
    expect(document.activeElement).toBe(row("Cake"));
  });
});

const crossDue = async (to: number) => {
  await resize(to);
  expect(screen.queryByRole("complementary") === null).toBe(to === NARROW);
};

describe("the side column going", () => {
  it.each(["Close", "Hall hire"])("hands focus from its %s to the item's row", async (held) => {
    await show(WIDE);
    await userEvent.click(row("Hall hire"));
    const aside = within(screen.getByRole("complementary"));
    (held === "Close"
      ? aside.getByRole("button", { name: held })
      : aside.getByRole("heading", { name: held })
    ).focus();
    await resize(NARROW);
    expect(document.activeElement).toBe(row("Hall hire"));
  });
});

describe("saving as you go", () => {
  it.each([WIDE, NARROW])(
    "moves on to the next field with the keyboard in it, at %ipx",
    async (width) => {
      await show(width);
      await userEvent.click(row("Hall hire"));
      await userEvent.fill(field("Quote"), "4800");
      await userEvent.click(field("Final price"));
      await userEvent.keyboard("4900");
      await waitFor(() => expect(patches()).toEqual([{ quotedMinor: 480_000 }]));
      await twoFrames();
      expect(focusedName()).toBe("Final price");
      expect(field("Final price").value).toBe("4900");
    },
  );
});

describe("the page at every width", () => {
  it.each([350, 382, 560, 767, 768, 895, 896, 1220, 1272, 1422, 1600])(
    "fits %ipx: every item in view, no sideways scroll, no row past 52rem",
    async (width) => {
      await show(width);
      await userEvent.click(row("Hall hire"));
      await twoFrames();
      const panel = screen.getByTestId("panel");
      expect(panel.scrollWidth).toBeLessThanOrEqual(width);
      const spill = [...panel.querySelectorAll("li, input, select, textarea, button, dd, aside")]
        .filter((el) => el.checkVisibility())
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.left < -1 || box.right > width + 1 || box.width === 0);
      expect(spill).toEqual([]);
      const widest = Math.max(
        ...ITEMS.map(([, , name]) => row(name).closest("li")!.getBoundingClientRect().width),
      );
      expect(widest).toBeLessThanOrEqual(52 * 16);
      expect(screen.queryByRole("complementary") !== null).toBe(width >= 768);
    },
  );

  it("keeps the total's card to a third of a small phone's screen", async () => {
    await show(382);
    const card = screen.getByRole("region", { name: "Budget so far" });
    expect(card.getBoundingClientRect().height).toBeLessThanOrEqual(580 / 3);
  });

  it.each([800, 940, 980])(
    "puts the details beside the list or not, never half, at %ipx with larger text",
    async (width) => {
      document.documentElement.style.setProperty("font-size", "20px");
      await show(width);
      await userEvent.click(row("Hall hire"));
      const list = row("Cake").closest("li")!.getBoundingClientRect();
      const price = field("Final price").getBoundingClientRect();
      expect(price.left >= list.right).toBe(width >= 960);
    },
  );
});

describe("room for long amounts, names and dates", () => {
  const LONG = 12_000_050;
  const DUE = 1_250_050;

  beforeEach(() => {
    server.state.vendors.push(
      vendorRow({ id: "ven_bloom", name: "Bower & Bloom", category: "florals" }),
    );
    server.state.items[0] = lineRow({
      id: "hall",
      category: "venue",
      name: "Hall hire",
      estimateMinor: LONG,
      quotedMinor: LONG,
      actualMinor: LONG,
    });
    server.state.payments.push(
      paymentRow({
        id: "far",
        budgetItemId: "hall",
        label: "Bond",
        amountMinor: DUE,
        dueAt: "2039-09-23",
      }),
    );
    for (const payment of server.state.payments) payment.amountMinor = DUE;
  });

  it.each([280, 350, 896, 1220])(
    "shows an amount of nine characters whole, at %ipx",
    async (width) => {
      await show(width);
      await userEvent.click(row("Hall hire"));
      await userEvent.fill(field("Amount"), "120000.50");
      const cut = ["Estimate", "Quote", "Final price", "Amount"].filter(
        (name) =>
          field(name).value !== "120000.50" || field(name).scrollWidth > field(name).clientWidth,
      );
      expect(cut).toEqual([]);
    },
  );

  it.each([280, 342, 896])(
    "shows the vendor just chosen by its whole name, at %ipx",
    async (width) => {
      await show(width);
      await userEvent.click(row("Hall hire"));
      await waitFor(() => expect(field("Vendor")).toBeInstanceOf(HTMLSelectElement));
      await userEvent.selectOptions(field("Vendor"), "Bower & Bloom");
      screen.getByRole("button", { name: "Cancel" });
      const look = getComputedStyle(field("Vendor"));
      const pen = document.createElement("canvas").getContext("2d")!;
      pen.font = look.font;
      const room =
        field("Vendor").clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight);
      expect(room).toBeGreaterThanOrEqual(pen.measureText("Bower & Bloom").width);
    },
  );

  it.each([280, 342, 896])(
    "keeps a payment's name, date and amount apart, at %ipx",
    async (width) => {
      await show(width);
      const due = within(screen.getByRole("region", { name: "Payments due" }));
      const more = due.queryByRole("button", { name: /^Show/ });
      if (more) await userEvent.click(more);
      await twoFrames();
      const rows = due.getAllByRole("listitem");
      expect(rows).toHaveLength(3);
      for (const line of rows) {
        const parts = within(line);
        const name = parts.getByText("Hall hire").getBoundingClientRect();
        const date = parts.getByText(/late$|2039$/).getBoundingClientRect();
        const amount = parts
          .getByText(formatMinor(DUE, "AUD", { wholeUnits: "exact" }))
          .getBoundingClientRect();
        expect(name.width).toBeGreaterThanOrEqual(8 * 16 - 1);
        expect(amount.left >= date.right || amount.top >= date.bottom - 1).toBe(true);
      }
    },
  );
});

describe("the wait for the vendors", () => {
  it.each([382, 900])("holds the card's height, at %ipx", async (width) => {
    server.state.items[0] = lineRow({
      id: "hall",
      category: "venue",
      name: "Hall hire",
      quotedMinor: 480_000,
      vendorId: "ven_hall",
    });
    const release = server.hold("GET /vendors");
    await show(width);
    const card = screen.getByRole("region", { name: "Budget so far" });
    const waiting = card.getBoundingClientRect().height;
    expect(screen.queryByTestId("budget-paid")).toBeNull();
    release();
    await screen.findByTestId("budget-paid");
    await twoFrames();
    expect(Math.abs(card.getBoundingClientRect().height - waiting)).toBeLessThanOrEqual(2);
  });

  it("is held for 300ms, and said once out of sight", async () => {
    server.state.items[0] = lineRow({
      id: "hall",
      category: "venue",
      name: "Hall hire",
      quotedMinor: 480_000,
      vendorId: "ven_hall",
    });
    const release = server.hold("GET /vendors");
    await show(900);
    const card = screen.getByRole("region", { name: "Budget so far" });
    const held = [...card.querySelectorAll<HTMLElement>(".late-in")];
    expect(held).toHaveLength(3);
    for (const el of held) {
      expect(getComputedStyle(el).animationName).toBe("late-in");
      expect(el.closest('[aria-busy="true"]')).not.toBeNull();
    }
    const said = within(card).getByRole("status");
    expect(said).toHaveTextContent("Adding up your budget…");
    expect(said.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(said.closest("[aria-busy]")).toBeNull();
    release();
    await screen.findByTestId("budget-paid");
    expect(card.querySelector(".late-in")).toBeNull();
    expect(within(card).queryByRole("status")).toBeNull();
  });
});

describe("the side column beside a long list", () => {
  it.each([
    ["a stop for the Tab key where it scrolls and holds no control", 300, false, "0"],
    ["no stop where it fits", 900, false, null],
    ["no stop where its own controls are stops", 300, true, null],
  ])("is %s", async (_, height, canEdit, stop) => {
    server.state.payments = Array.from({ length: 8 }, (__, at) =>
      paymentRow({ id: `p${at}`, budgetItemId: "hall", label: "Part", dueAt: "2020-01-10" }),
    );
    await show(WIDE, canEdit);
    await page.viewport(WIDE, height);
    await twoFrames();
    await twoFrames();
    const aside = screen.getByRole("complementary");
    expect(aside.scrollHeight > aside.clientHeight).toBe(height === 300);
    expect(aside.getAttribute("tabindex")).toBe(stop);
  });

  it("stays in view, and scrolls on its own to its last control", async () => {
    await show(WIDE);
    await userEvent.click(row("Hall hire"));
    await page.viewport(WIDE, 420);
    await twoFrames();
    const aside = screen.getByRole("complementary");
    const last = within(aside).getByRole("button", { name: "Delete item" });
    window.scrollTo(0, document.documentElement.scrollHeight);
    await twoFrames();
    const seen = () => {
      const box = aside.getBoundingClientRect();
      return [box.top >= 0, box.bottom <= window.innerHeight];
    };
    expect(seen()).toEqual([true, true]);
    aside.scrollTo(0, aside.scrollHeight);
    await twoFrames();
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(seen()).toEqual([true, true]);
  });
});

describe("the bar", () => {
  const box = (el: Element) => el.getBoundingClientRect();
  const ends = () => {
    const bar = screen.getByTestId("budget-bar");
    const inner = bar.getBoundingClientRect().left + bar.clientLeft;
    return ["paid", "agreed", "estimated"].map(
      (part) => (box(bar.querySelector(`[data-part="${part}"]`)!).right - inner) / bar.clientWidth,
    );
  };
  const settled = async () => {
    await twoFrames();
    await Promise.all(document.getAnimations().map((a) => a.finished));
  };

  beforeEach(() => {
    server.state.items = [
      lineRow({ id: "hall", category: "venue", name: "Hall hire", actualMinor: 1_000_000 }),
      lineRow({ id: "cake", category: "cake", name: "Cake", quotedMinor: 600_000 }),
    ];
    server.state.payments = [
      paymentRow({ id: "a", budgetItemId: "hall", amountMinor: 400_000, paidAt: 5 }),
    ];
  });

  it("ends each part at its share of the total", async () => {
    await show(WIDE);
    await settled();
    const [paid, agreed, estimated] = ends();
    expect(paid).toBeCloseTo(0.1, 2);
    expect(agreed).toBeCloseTo(0.25, 2);
    expect(estimated).toBeCloseTo(0.4, 2);
  });

  it("lies with Paid over Agreed, and Agreed over Estimated", async () => {
    await show(WIDE);
    await settled();
    const bar = screen.getByTestId("budget-bar").getBoundingClientRect();
    const onTop = [0.05, 0.2, 0.35].map((share) =>
      document
        .elementsFromPoint(bar.left + bar.width * share, bar.top + bar.height / 2)
        .find((el) => el.hasAttribute("data-part"))
        ?.getAttribute("data-part"),
    );
    expect(onTop).toEqual(["paid", "agreed", "estimated"]);
  });

  it("fills to its end and no further once the total is passed", async () => {
    server.state.budgetTotalMinor = 800_000;
    await show(WIDE);
    await settled();
    const [paid, agreed, estimated] = ends();
    expect(paid).toBeCloseTo(0.25, 2);
    expect(agreed).toBeCloseTo(0.625, 2);
    expect(estimated).toBeCloseTo(1, 2);
  });

  it("tells its parts apart when the system picks the colours", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await show(WIDE);
    const bar = screen.getByTestId("budget-bar");
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      return `${s.backgroundColor} ${s.backgroundImage}`;
    };
    const looks = [bar, ...bar.querySelectorAll("[data-part]")].map(look);
    expect(new Set(looks).size).toBe(4);
  });
});

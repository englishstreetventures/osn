import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_amy" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));

import BudgetView from "../../src/components/BudgetView";
import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import HostsPanel from "../../src/components/HostsPanel";
import RegistryView from "../../src/components/RegistryView";
import RsvpView from "../../src/components/RsvpView";
import SeatingView from "../../src/components/SeatingView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache, setCachedEvents } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetRegistryCache } from "../../src/lib/registry-store";
import { PanelShell } from "../test-support/panel-shell";
import { eventPayload, guestList } from "../test-support/rsvp-guests";

const PAYLOAD = { events: [eventPayload("evt_ceremony", "Ceremony", guestList(12), 0)] };

const VIEWPORTS = [
  { name: "390", width: 390, height: 1100, compact: true },
  { name: "1280", width: 1280, height: 900, compact: false },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `__screenshots__/soft-shapes.browser.test.tsx/${name}.png`;

const corner = (el: Element) => getComputedStyle(el).borderTopLeftRadius;

function shape(name: string, el: Element) {
  const height = Math.round(el.getBoundingClientRect().height * 100) / 100;
  const radius = corner(el);
  return { name, height, corner: radius, pill: Number.parseFloat(radius) >= height / 2 };
}

const FILTER = { height: 28, corner: "14px", pill: true };
const FORM_FIELD = { height: 34, corner: "14px", pill: false };

const ACTION_HEIGHT = 34;

function misfits(fields: Record<string, Element>, actions: Record<string, Element> = {}) {
  const off: object[] = [];
  for (const [name, field] of Object.entries(fields)) {
    const measured = shape(name, field);
    const { height, corner: radius, pill } = measured;
    if (height !== FORM_FIELD.height || radius !== FORM_FIELD.corner || pill !== FORM_FIELD.pill) {
      off.push(measured);
    }
  }
  for (const [name, action] of Object.entries(actions)) {
    const height = Math.round(action.getBoundingClientRect().height * 100) / 100;
    if (height !== ACTION_HEIGHT) off.push({ name, height });
  }
  return off;
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

async function renderRsvps() {
  authFetch.mockResolvedValue(
    new Response(JSON.stringify(PAYLOAD), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  render(() => (
    <PanelShell>
      <RsvpView weddingId="wed_1" canEdit />
    </PanelShell>
  ));
  await vi.waitFor(() => expect(document.querySelector('input[type="search"]')).not.toBeNull(), {
    timeout: 5_000,
  });
  await document.fonts.ready;
}

async function openEditor() {
  const [record] = await screen.findAllByRole("button", { name: /^Record reply for / });
  record!.click();
  const save = await screen.findByRole("button", { name: "Save reply" });
  return save.closest("form")!;
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetBudgetCache();
  __resetRegistryCache();
  __resetHostsCache();
  __resetEventsCache();
  delete document.documentElement.dataset.theme;
});

describe("the RSVP page's corners", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`draws fields at 14px and buttons as pills, ${viewport.name}px ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        await renderRsvps();

        const searchBox = document.querySelector('input[type="search"]')!;
        expect(shape("search", searchBox)).toEqual({ name: "search", ...FILTER });
        const sort = screen.queryByRole("combobox", { name: "Sort guests" });
        expect(sort && shape("sort", sort)).toEqual(
          viewport.compact ? { name: "sort", ...FILTER } : null,
        );
        searchBox.scrollIntoView({ block: "start" });
        await page.screenshot({ path: shot(`rsvp-bar-${viewport.name}-${theme}`) });

        const form = await openEditor();
        const fields = [...form.querySelectorAll("select, textarea")];
        expect(fields.length).toBeGreaterThan(0);
        for (const field of fields) {
          expect(corner(field)).toBe("14px");
          expect(14).toBeLessThan(field.getBoundingClientRect().height / 2);
        }
        expect(misfits({ status: within(form).getByRole("combobox", { name: "Status" }) })).toEqual(
          [],
        );
        expect(corner(form)).toBe(viewport.compact ? "6px" : "0px");

        const save = within(form).getByRole("button", { name: "Save reply" });
        const saveCorner = Number.parseFloat(corner(save));
        expect(saveCorner).toBeGreaterThanOrEqual(save.getBoundingClientRect().height / 2);
        expect(saveCorner).toBeGreaterThan(16);

        form.scrollIntoView({ block: "center" });
        await page.screenshot({ path: shot(`rsvp-editor-${viewport.name}-${theme}`) });
      });
    }
  }

  it("shows every sort choice whole in the phone's sort select", async () => {
    const phone = VIEWPORTS.find((viewport) => viewport.compact)!;
    await page.viewport(phone.width, phone.height);
    await renderRsvps();
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Sort guests" });
    const style = getComputedStyle(select);
    const room =
      select.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${style.font};letter-spacing:${style.letterSpacing};text-transform:${style.textTransform}`;
    document.body.append(probe);
    const cut = [...select.options].flatMap((option) => {
      probe.textContent = option.textContent;
      const width = probe.getBoundingClientRect().width;
      return width > room ? [`${option.textContent}: ${width.toFixed(1)}px in ${room}px`] : [];
    });
    probe.remove();
    expect(select.options.length).toBe(6);
    expect(cut).toEqual([]);
  });
});

const BUDGET = {
  items: [
    {
      id: "it",
      weddingId: "wed_1",
      category: "venue",
      name: "Reception venue",
      estimateMinor: 1_200_000,
      quotedMinor: null,
      actualMinor: null,
      notes: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  payments: [],
  budgetTotalMinor: null,
  currency: "AUD",
  events: [],
};

describe("the budget's form fields", () => {
  afterEach(() => commands.emulateMedia({ reducedMotion: "no-preference" }));

  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`draws every field and the buttons beside them at 34px, ${viewport.name}px ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        await commands.emulateMedia({ reducedMotion: "reduce" });
        authFetch.mockResolvedValue(json(BUDGET));
        render(() => <BudgetView weddingId="wed_1" canEdit canManage />);
        (await screen.findByRole("button", { name: "Set a budget" })).click();
        const total = await screen.findByRole("spinbutton", { name: "Total budget (AUD)" });
        await document.fonts.ready;
        const capRow = within(total.closest("form")!);
        expect(
          misfits(
            { total },
            {
              "budget Save": capRow.getByRole("button", { name: "Save" }),
              "budget Cancel": capRow.getByRole("button", { name: "Cancel" }),
            },
          ),
        ).toEqual([]);

        const opener = screen.getByRole("button", { name: "Add item" });
        opener.click();
        const service = await screen.findByRole("combobox", { name: "Service" });
        expect(
          misfits(
            {
              service,
              item: screen.getByRole("textbox", { name: "Item" }),
              estimate: screen.getByRole("spinbutton", { name: "Estimate (optional)" }),
            },
            { opener, "Add to budget": screen.getByRole("button", { name: "Add to budget" }) },
          ),
        ).toEqual([]);

        screen.getByRole("button", { name: "Reception venue" }).click();
        (await screen.findByRole("button", { name: "Price it per head" })).click();
        const perHead = await screen.findByRole("spinbutton", { name: "Price per head (AUD)" });
        const payment = screen.getByRole("textbox", { name: "Payment" });
        expect(
          misfits(
            {
              estimate: screen.getByRole("spinbutton", { name: "Estimate" }),
              quote: screen.getByRole("spinbutton", { name: "Quote" }),
              "final price": screen.getByRole("spinbutton", { name: "Final price" }),
              payment,
              amount: screen.getByRole("spinbutton", { name: "Amount" }),
              due: screen.getByLabelText("Due (optional)"),
              "price per head": perHead,
            },
            { "Add payment": screen.getByRole("button", { name: "Add payment" }) },
          ),
        ).toEqual([]);

        total.scrollIntoView({ block: "start" });
        await page.screenshot({ path: shot(`budget-top-${viewport.name}-${theme}`) });
        payment.scrollIntoView({ block: "center" });
        await page.screenshot({ path: shot(`budget-fields-${viewport.name}-${theme}`) });
      });
    }
  }
});

const REGISTRY_ITEM = {
  id: "itm_1",
  weddingId: "wed_1",
  kind: "product",
  title: "Copper pan",
  description: null,
  imageKey: null,
  imageCrop: null,
  externalUrl: null,
  priceMinor: 12_000,
  quantityWanted: 1,
  quantityClaimed: 0,
  allowPartial: false,
  targetMinor: null,
  category: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};

const REGISTRY = {
  settings: {
    weddingId: "wed_1",
    published: false,
    headline: null,
    message: null,
    cashGiftsEnabled: false,
    shippingAddress: null,
    shippingVisibleFrom: null,
    stripeConnected: false,
    stripeChargesEnabled: false,
    updatedAt: null,
  },
  items: [REGISTRY_ITEM],
  gifts: [],
  giftsHasMore: false,
  giftSummary: null,
  currency: "AUD",
  contributionsPrimaryMinor: 0,
  contributionsOtherCurrencyCount: 0,
  takesPayments: true,
};

describe("the registry's form fields", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`draws the add form and the inline editor at 34px, ${viewport.name}px ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        authFetch.mockResolvedValue(json(REGISTRY));
        render(() => (
          <RegistryView weddingId="wed_1" weddingSlug="nadia-and-sam" view="list" canEdit />
        ));
        const gift = await screen.findByRole("textbox", { name: "Gift" });
        await document.fonts.ready;

        expect(
          misfits({
            gift,
            price: screen.getByRole("spinbutton", { name: "Price (optional)" }),
            "how many": screen.getByRole("spinbutton", { name: "How many" }),
            link: screen.getByRole("textbox", { name: "Link (optional)" }),
          }),
        ).toEqual([]);
        gift.scrollIntoView({ block: "start" });
        await page.screenshot({ path: shot(`registry-add-${viewport.name}-${theme}`) });

        screen.getByRole("button", { name: "Edit Copper pan" }).click();
        const save = await screen.findByRole("button", { name: "Save" });
        const editor = within(save.closest("form")!);
        editor.getByRole("button", { name: "Use a shop link" }).click();
        const shopLink = await editor.findByRole("textbox", { name: "Shop link" });
        expect(
          misfits(
            {
              "edit gift": editor.getByRole("textbox", { name: "Gift" }),
              "edit price": editor.getByRole("spinbutton", { name: "Price" }),
              "edit how many": editor.getByRole("spinbutton", { name: "How many" }),
              "edit category": editor.getByRole("textbox", { name: "Category" }),
              "edit link": editor.getByRole("textbox", { name: "Link" }),
              "shop link": shopLink,
            },
            { "Find pictures": editor.getByRole("button", { name: "Find pictures" }) },
          ),
        ).toEqual([]);
        shopLink.scrollIntoView({ block: "center" });
        await page.screenshot({ path: shot(`registry-edit-${viewport.name}-${theme}`) });
      });
    }
  }
});

const HOSTS = [
  { hostId: "whost_amy", osnProfileId: "usr_amy", handle: "amy", role: "owner", createdAt: 0 },
  { hostId: "whost_jo", osnProfileId: "usr_jo", handle: "jo", role: "editor", createdAt: 1 },
];

describe("the co-host form", () => {
  for (const viewport of VIEWPORTS) {
    it(`draws the handle field and Add host at 34px, ${viewport.name}px`, async () => {
      await page.viewport(viewport.width, viewport.height);
      authFetch.mockImplementation(async () =>
        json({ hosts: HOSTS, total: HOSTS.length, peopleLimit: null }),
      );
      render(() => (
        <div class="bg-bg text-text @container/panel" style={{ padding: "16px" }}>
          <HostsPanel weddingId="wed_1" callerRole="owner" />
        </div>
      ));
      const handle = await screen.findByRole("combobox", { name: "Musubi handle" });
      const handleBox = handle.closest('[class*="rounded-ui-field"]');
      await document.fonts.ready;

      expect(handleBox).not.toBeNull();
      expect(handleBox?.contains(handle)).toBe(true);
      expect(
        misfits(
          { handle: handleBox ?? handle },
          { "Add host": screen.getByRole("button", { name: /^Add (host|as owner)$/ }) },
        ),
      ).toEqual([]);
      handle.scrollIntoView({ block: "center" });
      await page.screenshot({ path: shot(`hosts-add-${viewport.name}`) });
    });
  }
});

function filterMisfits(filters: Record<string, Element>, actions: Record<string, Element> = {}) {
  const off: object[] = [];
  for (const [name, el] of Object.entries(filters)) {
    const measured = shape(name, el);
    const { height, corner: radius, pill } = measured;
    if (height !== FILTER.height || radius !== FILTER.corner || pill !== FILTER.pill) {
      off.push(measured);
    }
  }
  for (const [name, el] of Object.entries(actions)) {
    const height = Math.round(el.getBoundingClientRect().height * 100) / 100;
    if (height !== FILTER.height) off.push({ name, height });
  }
  return off;
}

const SEATING_CHART = {
  event: { id: "e_rec", name: "Reception" },
  tables: [{ id: "t1", name: "Table 1", capacity: 8, sortOrder: 0 }],
  guests: [],
};

async function renderDirectory() {
  authFetch.mockResolvedValue(json({ listings: [], total: 0 }));
  render(() => <DirectoryBrowseView weddingId="wed_1" canEdit />);
  const category = await screen.findByRole("combobox", { name: "Category" });
  await document.fonts.ready;
  return {
    filters: {
      category,
      keyword: screen.getByRole("textbox", { name: "Keyword" }),
      location: screen.getByRole("textbox", { name: "Location" }),
    },
    actions: { "Clear filters": screen.getByRole("button", { name: "Clear filters" }) },
  };
}

async function renderSeating() {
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
  authFetch.mockResolvedValue(json(SEATING_CHART));
  render(() => (
    <div class="bg-bg text-text @container/panel min-h-screen p-6">
      <SeatingView weddingId="wed_1" weddingSlug="ada-and-bo" canEdit canManage />
    </div>
  ));
  const event = await screen.findByRole("combobox", { name: "Event" });
  await screen.findByRole("region", { name: "Table 1" });
  return {
    filters: { event },
    actions: {
      Print: screen.getByRole("button", { name: "Print" }),
      "Download seating CSV": screen.getByRole("button", { name: "Download seating CSV" }),
    },
  };
}

describe("the filters outside a view bar", () => {
  for (const viewport of VIEWPORTS) {
    it(`draw the directory's and the seating chart's filters as 28px pills, ${viewport.name}px`, async () => {
      await page.viewport(viewport.width, viewport.height);
      const directory = await renderDirectory();
      expect(filterMisfits(directory.filters, directory.actions)).toEqual([]);
      await page.screenshot({ path: shot(`directory-filters-${viewport.name}`) });
      cleanup();

      const seating = await renderSeating();
      expect(filterMisfits(seating.filters, seating.actions)).toEqual([]);
      await page.screenshot({ path: shot(`seating-filter-${viewport.name}`) });
    });
  }
});

const TALL_FACE = "Tall line";
const TALL_FONT_CSS = `
@font-face {
  font-family: "${TALL_FACE}";
  src: local("Arial"), local("Helvetica"), local("Liberation Sans"), local("DejaVu Sans");
  ascent-override: 150%;
  descent-override: 50%;
  line-gap-override: 0%;
}
.tall-line select, .tall-line input, .tall-line button {
  font-family: "${TALL_FACE}" !important;
}
`;

describe("a filter's height", () => {
  afterEach(() => {
    document.getElementById("tall-line")?.remove();
    document.documentElement.classList.remove("tall-line");
  });

  it("is its own, not the font's: every filter is 28px under a font with a tall line, 390px", async () => {
    await page.viewport(390, 1100);
    const style = document.createElement("style");
    style.id = "tall-line";
    style.textContent = TALL_FONT_CSS;
    document.head.append(style);
    document.documentElement.classList.add("tall-line");
    expect(await document.fonts.load(`13px "${TALL_FACE}"`)).not.toEqual([]);

    await renderRsvps();
    expect(
      filterMisfits({
        search: document.querySelector('input[type="search"]')!,
        sort: screen.getByRole("combobox", { name: "Sort guests" }),
      }),
    ).toEqual([]);
    await page.screenshot({ path: shot("rsvp-bar-tall-line-390") });
    cleanup();

    const directory = await renderDirectory();
    expect(filterMisfits(directory.filters, directory.actions)).toEqual([]);
    await page.screenshot({ path: shot("directory-filters-tall-line-390") });
    cleanup();

    const seating = await renderSeating();
    expect(filterMisfits(seating.filters, seating.actions)).toEqual([]);
    await page.screenshot({ path: shot("seating-filter-tall-line-390") });
  });
});

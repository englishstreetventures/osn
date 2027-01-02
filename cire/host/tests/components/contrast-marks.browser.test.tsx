import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));

import DatePicker from "../../src/components/DatePicker";
import EnquiryInbox from "../../src/components/EnquiryInbox";
import ModuleSidebar from "../../src/components/ModuleSidebar";
import RegistryImageField from "../../src/components/RegistryImageField";
import RegistryView from "../../src/components/RegistryView";
import { localDay } from "../../src/lib/days";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";
import { createLinkPreviews } from "../../src/lib/link-preview";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import {
  __resetRegistryCache,
  type RegistryItem,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import { PanelShell } from "../test-support/panel-shell";
import { drawnContrast, shot } from "../test-support/screenshot";

const contrast = (forcedColors: "active" | "none") => commands.emulateMedia({ forcedColors });

beforeEach(async () => {
  authFetch.mockReset();
  authFetch.mockReturnValue(new Promise(() => {}));
  await contrast("active");
});

afterEach(async () => {
  cleanup();
  __resetRegistryCache();
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
  await commands.emulateMedia({ forcedColors: "none", colorScheme: "light" });
  await page.viewport(1280, 900);
});

function outline(el: Element): string {
  const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(el);
  return outlineStyle === "none" ? "none" : `${outlineWidth} ${outlineStyle} ${outlineOffset}`;
}

const line = (el: Element) => getComputedStyle(el).textDecorationLine;

async function inkAt(el: Element, x: number, rows = 3): Promise<boolean> {
  const img = await shot(el);
  const scale = img.width / el.getBoundingClientRect().width;
  return Array.from({ length: Math.ceil(rows * scale) }, (_, y) =>
    img.at(Math.floor(x * scale), y),
  ).some(([r, g, b]) => r + g + b < 384);
}

describe("the enquiry on screen beside the list", () => {
  const enquiry = (id: string, vendorName: string): EnquiryListItem => ({
    id,
    weddingId: "w",
    directoryVendorId: "dv",
    vendorId: "v",
    zapChatId: "c",
    routing: "thread",
    emailCarriesAddress: false,
    emailed: false,
    emailFailed: false,
    emailedUnclaimed: false,
    senderLeft: false,
    status: "quoted",
    createdBy: "p",
    quotedMinor: null,
    lastMessageAt: 1,
    createdAt: 1,
    updatedAt: 1,
    vendorName,
    category: "florals",
  });
  const draw = () =>
    render(() => (
      <div class="bg-bg p-6">
        <EnquiryInbox
          items={[enquiry("a", "Blue Roses"), enquiry("b", "Bower & Bloom")]}
          canEdit
          currency="AUD"
          selectedId="a"
          onOpen={() => {}}
        />
      </div>
    ));
  const row = (name: RegExp) => screen.getByRole("button", { name });

  it("has an edge inside its row, clear of the focus ring", async () => {
    draw();
    const open = row(/Blue Roses/);
    expect(outline(open.parentElement!)).toBe("2px solid -5px");
    expect(outline(row(/Bower/).parentElement!)).toBe("none");

    await userEvent.tab();
    expect(document.activeElement).toBe(open);
    expect(outline(open)).toBe("2px solid 2px");
    expect(outline(open.parentElement!)).toBe("2px solid -5px");
  });

  it("has no edge in the portal's own colours", async () => {
    await contrast("none");
    draw();
    expect(outline(row(/Blue Roses/).parentElement!)).toBe("none");
  });
});

describe("the gift open beside the list", () => {
  const gift = (id: string, title: string, sortOrder: number): RegistryItem => ({
    id,
    weddingId: "wed_1",
    kind: "product",
    title,
    description: null,
    imageKey: null,
    imageCrop: null,
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 2,
    quantityClaimed: 1,
    allowPartial: false,
    targetMinor: null,
    category: null,
    sortOrder,
    createdAt: 1,
    updatedAt: 1,
  });

  it("has an edge the others lack", async () => {
    await page.viewport(1600, 900);
    setCachedRegistry("wed_1", {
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
        stripeConnectedByOsnProfileId: null,
        moneyGiftsBlockedBy: "stripe_not_ready",
        stripeAccountGeneration: null,
        updatedAt: null,
      },
      items: [gift("a", "Copper pan", 0), gift("b", "Kettle", 1)],
      gifts: [],
      giftsHasMore: false,
      giftSummary: null,
      currency: "AUD",
      contributionsPrimaryMinor: 0,
      contributionsOtherCurrencyCount: 0,
      takesPayments: true,
    });
    render(() => (
      <PanelShell>
        <RegistryView weddingId="wed_1" weddingSlug="wed-1" view="list" canEdit />
      </PanelShell>
    ));
    const card = (id: string) =>
      document.querySelector(`[data-pick="${id}"]`)!.closest<HTMLElement>("li")!;
    await waitFor(() => card("a"));
    expect(outline(card("a"))).toBe("none");
    await userEvent.click(document.querySelector<HTMLElement>('[data-pick="a"]')!);
    await waitFor(() => expect(outline(card("a"))).toBe("2px solid -5px"));
    expect(outline(card("b"))).toBe("none");
  });
});

describe("today in the date picker", () => {
  it("is underlined, and the day chosen has an edge", async () => {
    const now = localDay(epochMilliseconds());
    const chosen = `${now.slice(0, 8)}${now.endsWith("-10") ? "11" : "10"}`;
    render(() => <DatePicker label="Wedding date" value={chosen} onChange={() => {}} />);
    await userEvent.click(document.querySelector("button")!);
    const grid = await waitFor(() => screen.getByRole("grid"));
    const today = grid.querySelector('[aria-current="date"]')!;
    const picked = grid.querySelector('[aria-selected="true"]')!;
    const other = grid.querySelector('[aria-selected="false"]:not([aria-current])')!;
    expect([today, picked, other].map(line)).toEqual(["underline", "none", "none"]);
    expect([today, picked, other].map((el) => getComputedStyle(el).borderTopWidth)).toEqual([
      "0px",
      "1px",
      "0px",
    ]);
    await contrast("none");
    expect(line(today)).toBe("none");
  });
});

describe("where the host is in the portal", () => {
  function mountAt(width: number, active: "guests" | "events" | "budget" = "guests") {
    return render(() => (
      <div class="bg-bg @container/shell" style={{ width: `${width}px` }}>
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active={active}
          tier="crimson"
          counts={{ guests: { shown: "84/120", spoken: "84 of 120 replied" } }}
          onSelect={() => {}}
        />
      </div>
    ));
  }
  const rail = (container: HTMLElement) =>
    within(container.querySelector<HTMLElement>("nav[aria-label='Wedding modules']")!);

  for (const folded of [false, true]) {
    it(`has an edge round its row of the ${folded ? "folded " : ""}rail`, async () => {
      if (folded) localStorage.setItem(RAIL_PREFERENCE_KEY, "collapsed");
      const { container } = mountAt(1200, "events");
      const here = rail(container).getByRole("button", { name: "Events" });
      const other = rail(container).getByRole("button", { name: /^Guests/ });
      const middle = (el: Element) => el.getBoundingClientRect().width / 2;
      await waitFor(async () => expect(await inkAt(here, middle(here))).toBe(true));
      expect(await inkAt(other, middle(other))).toBe(false);
    });
  }

  it("keeps the dot of a row with a count on the folded rail", async () => {
    localStorage.setItem(RAIL_PREFERENCE_KEY, "collapsed");
    const { container } = mountAt(1200, "events");
    const dot = await waitFor(() => {
      const found = container.querySelector<HTMLElement>("[data-rail-dot]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(await inkAt(dot, 3, 4)).toBe(true);
  });

  it("has an edge round its icon in the phone's bar, which moves nothing", async () => {
    await page.viewport(390, 844);
    mountAt(390);
    const bar = await waitFor(() => screen.getByRole("navigation", { name: "Main modules" }));
    const tab = (name: string) => within(bar).getByRole("button", { name });
    const mark = (name: string) => tab(name).querySelector("span")!;
    expect(getComputedStyle(mark("Guests")).borderTopWidth).toBe("1px");
    expect(getComputedStyle(mark("Events")).borderTopWidth).toBe("0px");
    expect(await inkAt(mark("Guests"), 24)).toBe(true);
    expect(await inkAt(mark("Events"), 24)).toBe(false);
    const icon = (name: string) => {
      const box = tab(name).querySelector("svg")!.getBoundingClientRect();
      const around = tab(name).getBoundingClientRect();
      return [box.top - around.top, box.left + box.width / 2 - around.left - around.width / 2].map(
        (at) => Math.round(at * 10) / 10 + 0,
      );
    };
    expect(icon("Guests")).toEqual(icon("Events"));
  });

  it("has an edge round More's icon where the page is behind it", async () => {
    await page.viewport(390, 844);
    mountAt(390, "budget");
    const bar = await waitFor(() => screen.getByRole("navigation", { name: "Main modules" }));
    const mark = (name: string | RegExp) =>
      within(bar).getByRole("button", { name }).querySelector("span")!;
    const more = mark(/open wedding navigation$/);
    expect(getComputedStyle(more).borderTopWidth).toBe("1px");
    expect(getComputedStyle(mark("Guests")).borderTopWidth).toBe("0px");
    expect(await inkAt(more, 24)).toBe(true);
    expect(await inkAt(mark("Guests"), 24)).toBe(false);
  });

  it("has its word underlined in the phone's menu", async () => {
    await page.viewport(390, 844);
    mountAt(390);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: /open wedding navigation$/ })),
    );
    const menu = await waitFor(() =>
      screen.getByRole("navigation", { name: "All wedding modules" }),
    );
    const tile = (name: string) => within(menu).getByRole("button", { name });
    expect(line(tile("Guests"))).toBe("underline");
    expect(line(tile("Events"))).toBe("none");
  });

  it("has none of these in the portal's own colours", async () => {
    await contrast("none");
    await page.viewport(390, 844);
    mountAt(390);
    const bar = await waitFor(() => screen.getByRole("navigation", { name: "Main modules" }));
    const mark = within(bar).getByRole("button", { name: "Guests" }).querySelector("span")!;
    expect(getComputedStyle(mark).borderTopWidth).toBe("0px");
  });
});

describe("how a gift's picture is added", () => {
  it("has an edge on the way chosen", async () => {
    render(() => (
      <RegistryImageField
        weddingId="wed_1"
        imageKey={null}
        onChange={() => {}}
        idPrefix="t"
        previews={createLinkPreviews(() => authFetch())}
      />
    ));
    const link = screen.getByRole("button", { name: "Use a shop link" });
    const upload = screen.getByRole("button", { name: "Upload a photo" });
    expect([link, upload].map(outline)).toEqual(["none", "none"]);
    await userEvent.click(link);
    expect([link, upload].map(outline)).toEqual(["1px solid 0px", "none"]);
  });
});

describe("an icon with a tint of its own", () => {
  const ICON_MIN = 3;

  for (const colorScheme of ["light", "dark"] as const) {
    it(`is drawn in the text's colour on a ${colorScheme} contrast theme`, async () => {
      await page.viewport(390, 844);
      await commands.emulateMedia({ forcedColors: "active", colorScheme });
      render(() => (
        <div class="bg-bg p-6">
          <DatePicker label="Wedding date" value="2027-02-14" onChange={() => {}} />
          <div class="@container/shell" style={{ width: "390px" }}>
            <ModuleSidebar
              weddingId="wed_test"
              weddingSlug="test-wedding"
              canManage={false}
              active="guests"
              tier="crimson"
              onSelect={() => {}}
            />
          </div>
        </div>
      ));
      const field = screen.getByRole("button", { name: /Wedding date/ });
      expect(await drawnContrast(field.querySelector("svg")!)).toBeGreaterThanOrEqual(ICON_MIN);
      await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
      const menu = await waitFor(() =>
        screen.getByRole("navigation", { name: "All wedding modules" }),
      );
      const tile = within(menu).getByRole("button", { name: "Events" }).querySelector("svg")!;
      await waitFor(async () => expect(await drawnContrast(tile)).toBeGreaterThanOrEqual(ICON_MIN));
    });
  }
});

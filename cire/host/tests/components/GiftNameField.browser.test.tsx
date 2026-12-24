import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  redirectToLogin: () => {},
}));

import RegistryView from "../../src/components/RegistryView";
import {
  __resetRegistryCache,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import { backdrop, over } from "../test-support/painted";

const LINK = "https://shop.example/kettle";
const TITLES = {
  shop: "Stagg pour-over kettle, matte black, 1 litre | Free delivery over $50 | The Big Kitchen Shop",
  word: "W".repeat(200),
} as const;

const SNAPSHOT = {
  settings: { weddingId: "wed_1", published: false, moneyGiftsBlockedBy: null },
  items: [
    {
      id: "a",
      weddingId: "wed_1",
      kind: "product",
      title: "Kettle",
      description: "For slow mornings.",
      imageKey: null,
      imageCrop: null,
      externalUrl: LINK,
      priceMinor: 12_000,
      quantityWanted: 1,
      quantityClaimed: 0,
      allowPartial: false,
      targetMinor: null,
      category: "Kitchen",
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  gifts: [],
  giftsHasMore: false,
  giftSummary: null,
  currency: "AUD",
  contributionsPrimaryMinor: 0,
  contributionsOtherCurrencyCount: 0,
  takesPayments: true,
} as unknown as RegistrySnapshot;

const VIEWPORTS = [
  { name: "390", width: 390, height: 1300 },
  { name: "1280", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `__screenshots__/GiftNameField.browser.test.tsx/${name}.png`;

const still = async (el: Element) => {
  await Promise.all(
    el
      .closest("form")!
      .getAnimations({ subtree: true })
      .map((a) => a.finished),
  );
};

const tops = (form: HTMLElement) =>
  [...form.querySelectorAll("input:not([type=radio])")].map((el) =>
    Math.round(el.getBoundingClientRect().top - form.getBoundingClientRect().top),
  );

const movedBy = (form: HTMLElement, before: number[]) =>
  tops(form).map((top, i) => (top === before[i] ? "still" : "moved"));

const stillness = (before: number[], width: number) =>
  before.map((_, i) => (i === 0 || width === 1280 ? "still" : "moved"));

beforeEach(() => {
  __resetRegistryCache();
  authFetch.mockReset();
});

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

function serve(title: string) {
  authFetch.mockImplementation(async () =>
    Response.json({ title, siteName: "Shop", images: ["https://shop.example/a.jpg"] }),
  );
  setCachedRegistry("wed_1", SNAPSHOT);
  render(() => (
    <div class="page-frame py-4">
      <RegistryView weddingId="wed_1" weddingSlug="nadia-and-sam" view="list" canEdit />
    </div>
  ));
}

async function offerIn(form: HTMLElement) {
  const offer = await within(form).findByRole("button", { name: /^Use the page’s title/ });
  await still(offer);
  return offer;
}

function whole(offer: HTMLElement, form: HTMLElement) {
  const box = offer.getBoundingClientRect();
  const card = form.getBoundingClientRect();
  return {
    insideTheForm: box.left >= card.left && box.right <= card.right,
    nothingCut: offer.scrollWidth <= offer.clientWidth && offer.scrollHeight <= offer.clientHeight,
    pageScrollsSideways:
      document.documentElement.scrollWidth > document.documentElement.clientWidth,
    tallEnoughToTap: box.height >= 44,
  };
}

const WHOLE = {
  insideTheForm: true,
  nothingCut: true,
  pageScrollsSideways: false,
  tallEnoughToTap: true,
};

describe.each(VIEWPORTS)("the offered name at $name", (viewport) => {
  it.each(THEMES)("shows the whole title in both forms, %s", async (theme) => {
    await page.viewport(viewport.width, viewport.height);
    document.documentElement.dataset.theme = theme;
    serve(TITLES.shop);
    await document.fonts.ready;

    const add = screen.getByRole("button", { name: "Add gift" }).closest("form")!;
    const before = tops(add);
    const link = within(add).getByRole("textbox", { name: "Link (optional)" });
    fireEvent.input(link, { target: { value: LINK } });
    link.focus();
    link.blur();
    const offer = await offerIn(add);
    expect(offer.textContent).toContain(TITLES.shop);
    expect(whole(offer, add)).toEqual(WHOLE);
    for (const text of offer.querySelectorAll("span span")) {
      const ground = backdrop(offer);
      const ink = over(getComputedStyle(text).color, ground);
      expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    }
    expect(movedBy(add, before)).toEqual(stillness(before, viewport.width));
    await page.screenshot({ path: shot(`add-${viewport.name}-${theme}`) });

    screen.getByRole("button", { name: "Edit Kettle" }).click();
    const save = await screen.findByRole("button", { name: "Save" });
    const edit = save.closest("form")!;
    const name = within(edit).getByRole("textbox", { name: "Gift" });
    const editBefore = tops(edit);
    fireEvent.input(name, { target: { value: "" } });
    const editOffer = await offerIn(edit);
    expect(whole(editOffer, edit)).toEqual(WHOLE);
    expect(movedBy(edit, editBefore)).toEqual(stillness(editBefore, viewport.width));
    await page.screenshot({ path: shot(`edit-${viewport.name}-${theme}`) });

    editOffer.click();
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect((name as HTMLInputElement).value).toBe(TITLES.shop);
    expect((name as HTMLInputElement).selectionStart).toBe(TITLES.shop.length);
  });

  it("breaks one long word rather than run off the card", async () => {
    await page.viewport(viewport.width, viewport.height);
    serve(TITLES.word);
    const add = screen.getByRole("button", { name: "Add gift" }).closest("form")!;
    const link = within(add).getByRole("textbox", { name: "Link (optional)" });
    fireEvent.input(link, { target: { value: LINK } });
    link.focus();
    link.blur();
    expect(whole(await offerIn(add), add)).toEqual(WHOLE);
  });
});

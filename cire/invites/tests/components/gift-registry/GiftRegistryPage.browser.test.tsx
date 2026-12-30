import { decimalsOf } from "@cire/places/amount";
import { giftAmounts } from "@cire/places/gift-amount";
import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../src/styles/page.css";
import { GiftRegistryPage } from "../../../src/components/gift-registry/GiftRegistryPage";
import type { GiftRegistry } from "../../../src/lib/gift-registry-read";
import { Z_LAYER } from "../../../src/lib/z-index";
import { setBrowserText } from "../../test-support/browser-text";

const API = "https://api.test";
const SLUG = "anita-and-ben";
const MESSAGE = "This fund is no longer available.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const LIST: GiftRegistry = {
  headline: null,
  message: null,
  cashGiftsEnabled: true,
  currency: "AUD",
  items: [],
  funds: [
    {
      id: "fund-honeymoon",
      title: "Honeymoon in Kyoto",
      description: null,
      imageName: null,
      imageCrop: null,
      sortOrder: 0,
    },
  ],
};

async function openMoneyPanel(currency: string): Promise<HTMLElement> {
  document.cookie = "cire_claimed=1; Path=/";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      json(String(input).endsWith("/registry/mine") ? { claims: [] } : { ...LIST, currency }),
    ),
  );
  const { container } = render(() => (
    <GiftRegistryPage apiUrl={API} slug={SLUG} inviteHref={`/${SLUG}`} />
  ));
  await screen.findByRole("radio", { name: "Another amount" });
  return container.querySelector<HTMLElement>("[data-gift-money]")!;
}

afterEach(async () => {
  cleanup();
  await setBrowserText(16);
  resetToasts();
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  vi.unstubAllGlobals();
});

function toastFor(message: string) {
  const el = [...document.querySelectorAll<HTMLElement>(".ui-toast")].find(
    (t) => t.querySelector(".ui-toast__message")?.textContent === message,
  );
  if (!el) return null;
  let container: HTMLElement | null = el;
  while (container && getComputedStyle(container).position !== "fixed") {
    container = container.parentElement;
  }
  return { el, container };
}

describe("GiftRegistryPage — the closed-fund toast", () => {
  it("paints over the page at phone width, with its Refresh inside it", async () => {
    await page.viewport(375, 800);
    document.cookie = "cire_claimed=1; Path=/";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/contribute")) {
          return Promise.resolve(json({ error: "fund_unavailable" }, 409));
        }
        if (url.endsWith("/registry/mine")) return Promise.resolve(json({ claims: [] }));
        return Promise.resolve(json(LIST));
      }),
    );
    const { container } = render(() => (
      <GiftRegistryPage apiUrl={API} slug={SLUG} inviteHref={`/${SLUG}`} />
    ));

    fireEvent.click(await screen.findByRole("radio", { name: /Honeymoon in Kyoto/ }));
    fireEvent.submit(container.querySelector("[data-gift-money] form") as HTMLFormElement);
    await vi.waitFor(() => expect(toastFor(MESSAGE)).toBeTruthy());
    const found = toastFor(MESSAGE)!;

    expect(found.container, "the toast has no fixed container").toBeTruthy();
    const z = Number(getComputedStyle(found.container!).zIndex);
    expect(z).toBe(Z_LAYER.TOAST);
    expect(z).toBeGreaterThan(Z_LAYER.STICKY_RAIL);
    expect(z).toBeLessThan(Z_LAYER.CONSENT);
    expect(found.container!.closest("[data-gift-registry]")).toBeNull();

    const box = found.el.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    const refresh = screen.getByRole("button", { name: "Refresh" });
    const button = refresh.getBoundingClientRect();
    expect(button.width).toBeGreaterThan(0);
    expect(button.left).toBeGreaterThanOrEqual(box.left);
    expect(button.right).toBeLessThanOrEqual(box.right + 0.5);
    expect(refresh.scrollWidth, "the Refresh label overflows").toBeLessThanOrEqual(
      refresh.clientWidth + 1,
    );
    const words = found.el.querySelector(".ui-toast__message") as HTMLElement;
    const lineHeight = Number.parseFloat(getComputedStyle(words).lineHeight);
    expect(words.getBoundingClientRect().width, "the message is squeezed").toBeGreaterThanOrEqual(
      button.width,
    );
    expect(
      words.getBoundingClientRect().height,
      "the message wraps a word a line",
    ).toBeLessThanOrEqual(3 * lineHeight + 1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  });
});

describe("GiftRegistryPage — the money panel on a phone, at the reader's text size", () => {
  it.each([
    { width: 390, text: 16, currency: "AUD" },
    { width: 390, text: 32, currency: "IRR" },
    { width: 320, text: 32, currency: "AUD" },
    { width: 320, text: 32, currency: "IRR" },
  ])(
    "holds every fund, amount and field inside it, in $currency at $width px wide and $text px text",
    async ({ width, text, currency }) => {
      await page.viewport(width, 800);
      await setBrowserText(text);
      const panel = await openMoneyPanel(currency);
      fireEvent.click(screen.getByRole("radio", { name: "Another amount" }));
      const field = await screen.findByLabelText<HTMLInputElement>(/^Amount \(/);
      fireEvent.input(field, { target: { value: "1," } });
      const edge = panel.getBoundingClientRect().right;
      expect(edge).toBeLessThanOrEqual(width);
      const parts = [
        ...panel.querySelectorAll(
          "label, input:not(.sr-only), textarea, button, [data-gift-money-amount-help]",
        ),
      ];
      expect(parts.length).toBeGreaterThan(5);
      expect(
        parts
          .filter((part) => part.getBoundingClientRect().right > edge)
          .map((part) => part.textContent),
      ).toEqual([]);
    },
  );
});

describe("GiftRegistryPage — the money panel holds still on a phone", () => {
  const settled = async (el: Element) =>
    Promise.all(
      (el.closest("form") ?? el)
        .getAnimations({ subtree: true })
        .map((move) => move.finished.catch(() => undefined)),
    );

  it.each([
    { currency: "AUD", width: 320 },
    { currency: "AUD", width: 390 },
    { currency: "HUF", width: 360 },
    { currency: "IDR", width: 320 },
    { currency: "IDR", width: 390 },
    { currency: "IRR", width: 360 },
  ])(
    "keeps the button where it is whatever is typed, in $currency at $width px",
    async ({ currency, width }) => {
      await page.viewport(width, 900);
      const panel = await openMoneyPanel(currency);
      fireEvent.click(screen.getByRole("radio", { name: "Another amount" }));
      const field = await screen.findByLabelText<HTMLInputElement>(/^Amount \(/);
      await settled(field);
      const button = screen.getByRole("button", { name: "Continue to payment" });
      const line = panel.querySelector("[data-gift-money-amount-help]")!;
      const { offered, least, most } = giftAmounts(currency);
      const whole = 10 ** decimalsOf(currency);
      const seen: { typed: string; says: string; top: number }[] = [];
      for (const typed of [
        "",
        "5,",
        String(least / whole / 5),
        String((most / whole) * 2),
        String(offered[1] / whole),
      ]) {
        fireEvent.input(field, { target: { value: typed } });
        await vi.waitFor(() => expect(field.value).toBe(typed));
        seen.push({
          typed,
          says: line.textContent ?? "",
          top: button.getBoundingClientRect().top - panel.getBoundingClientRect().top,
        });
      }
      expect(new Set(seen.map(({ says }) => says)).size).toBe(5);
      expect(seen).toEqual(seen.map((each) => ({ ...each, top: seen[0]?.top })));
    },
  );

  it.each([
    { currency: "AUD", width: 320 },
    { currency: "HUF", width: 360 },
    { currency: "IDR", width: 360 },
    { currency: "NGN", width: 375 },
    { currency: "LBP", width: 390 },
  ])(
    "keeps the offers in their rows whichever is chosen, in $currency at $width px",
    async ({ currency, width }) => {
      await page.viewport(width, 900);
      await openMoneyPanel(currency);
      const group = screen.getByRole("group", { name: "How much to give" });
      const offers = [...group.querySelectorAll<HTMLInputElement>("input[type=radio]")];
      expect(offers).toHaveLength(4);
      const boxes: string[] = [];
      for (const offer of offers) {
        fireEvent.click(offer);
        await vi.waitFor(() =>
          expect(offer.closest("label")!.querySelector("[data-gift-choice-mark]")).not.toBeNull(),
        );
        const from = group.getBoundingClientRect();
        boxes.push(
          offers
            .map((each) => each.closest("label")!.getBoundingClientRect())
            .map((box) => [box.left - from.left, box.top - from.top, box.width].map(Math.round))
            .join(" / "),
        );
      }
      expect([...new Set(boxes)]).toEqual([boxes[0]]);
    },
  );

  it("draws a refused amount in the error colour once the guest leaves the field", async () => {
    await page.viewport(390, 900);
    const panel = await openMoneyPanel("AUD");
    fireEvent.click(screen.getByRole("radio", { name: "Another amount" }));
    const field = await screen.findByLabelText<HTMLInputElement>(/^Amount \(/);
    const line = panel.querySelector("[data-gift-money-amount-help]")!;
    const ink = () => getComputedStyle(line).color;
    const quiet = ink();
    fireEvent.input(field, { target: { value: "2" } });
    await vi.waitFor(() => expect(line.textContent).toContain("The least"));
    expect(ink()).toBe(quiet);
    fireEvent.blur(field);
    await vi.waitFor(() => expect(ink()).not.toBe(quiet));
    fireEvent.input(field, { target: { value: "20" } });
    await vi.waitFor(() => expect(ink()).toBe(quiet));
  });
});

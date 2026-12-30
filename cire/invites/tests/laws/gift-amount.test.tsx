import { CURRENCY_CODES } from "@cire/places";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { modelGift, typedTexts } from "../../../api/tests/laws/gift-amount-model";
import { GiftMoneyPanel } from "../../src/components/gift-registry/GiftMoneyPanel";

const realFetch = globalThis.fetch;
const RealNumberFormat = Intl.NumberFormat;

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  Intl.NumberFormat = RealNumberFormat;
});

function browserWithNoDecimals() {
  Intl.NumberFormat = class extends RealNumberFormat {
    constructor(_locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      super("en-AU", { minimumFractionDigits: 0, maximumFractionDigits: 0, ...options });
    }
  } as typeof Intl.NumberFormat;
}

function panel() {
  const sent: { amount: string; currency: string }[] = [];
  globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ error: "stripe_unavailable" }, { status: 502 });
  }) as unknown as typeof fetch;
  const [currency, setCurrency] = createSignal("AUD");
  const { container } = render(() => (
    <GiftMoneyPanel apiUrl="https://api.test" slug="w" currency={currency()} inviteHref="/w" />
  ));
  const button = screen.getByRole("button", { name: "Continue to payment" }) as HTMLButtonElement;
  const form = container.querySelector("form") as HTMLFormElement;
  const settle = () => waitFor(() => expect(button.textContent).toBe("Continue to payment"));
  return { sent, setCurrency, container, button, form, settle };
}

const figureIn = (words: string | null | undefined) =>
  (words ?? "").replace(/^\D*/, "").replace(/[^\d.]|\.$/g, "");

const GROUPS = Array.from({ length: 52 }, (_, group) =>
  CURRENCY_CODES.filter((_code, at) => at % 52 === group),
).map((codes) => [codes.join(" "), codes] as const);

describe("the gift page and the model", () => {
  it.each(GROUPS)(
    "take and show the same typed amounts, whatever decimals the browser gives: %s",
    async (_codes, currencies) => {
      browserWithNoDecimals();
      const { sent, setCurrency, container, button, form, settle } = panel();
      fireEvent.click(screen.getByText("Another amount"));
      const field = container.querySelector("[data-gift-money-amount]") as HTMLInputElement;
      const help = container.querySelector("[data-gift-money-amount-help]") as HTMLElement;
      const apart: unknown[] = [];
      let taken = 0;

      for (const currency of currencies) {
        setCurrency(currency);
        flush();
        let last = "";
        for (const text of typedTexts(currency, CURRENCY_CODES.indexOf(currency), 12)) {
          fireEvent.input(field, { target: { value: text } });
          const gift = modelGift(field.value, currency);
          const page = button.disabled ? null : figureIn(help.textContent);
          if (page !== null) {
            taken += 1;
            last = field.value;
          }
          if (page !== (gift?.shown ?? null)) apart.push({ currency, text, page, gift });
        }
        fireEvent.input(field, { target: { value: last } });
        fireEvent.submit(form);
        await settle();
        const body = sent.at(-1);
        if (body?.amount !== last || body.currency !== currency) {
          apart.push({ currency, last, body });
        }
      }

      expect(sent).toHaveLength(currencies.length);
      expect(taken).toBeGreaterThan(currencies.length * 10);
      expect(apart).toEqual([]);
    },
  );

  it.each(GROUPS)(
    "offer amounts the model takes, and send each as it is shown: %s",
    async (_codes, currencies) => {
      browserWithNoDecimals();
      const { sent, setCurrency, container, form, settle } = panel();
      const apart: unknown[] = [];

      for (const currency of currencies) {
        setCurrency(currency);
        flush();
        for (const place of [0, 1, 2]) {
          const choice = container.querySelectorAll<HTMLInputElement>('input[name="gift-amount"]')[
            place
          ]!;
          fireEvent.click(choice);
          const shown = figureIn(choice.closest("label")?.textContent);
          fireEvent.submit(form);
          await settle();
          const body = sent.at(-1);
          const gift = modelGift(body?.amount ?? "", currency);
          if (body?.currency !== currency || gift?.shown !== shown) {
            apart.push({ currency, place, shown, body, gift });
          }
        }
      }

      expect(sent).toHaveLength(currencies.length * 3);
      expect(apart).toEqual([]);
    },
  );
});

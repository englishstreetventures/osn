import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GiftMoneyPanel,
  giftMoneyMessage,
} from "../../../src/components/gift-registry/GiftMoneyPanel";
import { formatGiftPrice } from "../../../src/lib/gift-registry";
import type { GiftRegistryFund } from "../../../src/lib/gift-registry-read";

const API = "https://api.test";
const SLUG = "anita-and-ben";
const INVITE_HREF = `/${SLUG}`;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function stubFetch(response: Response) {
  const calls: { url: string; body: unknown }[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: init?.body === undefined ? null : JSON.parse(String(init.body)),
    });
    return response.clone();
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return { mock, calls };
}

function renderPanel(props: Partial<Parameters<typeof GiftMoneyPanel>[0]> = {}) {
  return render(() => (
    <>
      <GiftMoneyPanel apiUrl={API} slug={SLUG} currency="AUD" inviteHref={INVITE_HREF} {...props} />
      <Toaster />
    </>
  ));
}

const FUND_CLOSED = "This fund is no longer available.";

const realFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  resetToasts();
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

function captureNavigation() {
  return vi.fn();
}

describe("the hand-off", () => {
  it("sends the guest to Stripe's page, and never asks for a card itself", async () => {
    const assign = captureNavigation();
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({ navigate: assign });

    expect(container.querySelector('input[autocomplete*="cc-"]')).toBeNull();
    expect(container.textContent).not.toMatch(/card number|cvc|expiry/i);

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_1"),
    );
    expect(calls[0]?.url).toBe(`${API}/api/invite/${SLUG}/registry/contribute`);
  });

  it("marks the chosen amount with a tick as well as a colour", () => {
    const { container } = renderPanel();
    const marked = () =>
      [...container.querySelectorAll("[data-gift-choice-mark]")].map(
        (mark) => mark.closest("label")?.textContent ?? "",
      );
    expect(marked()).toHaveLength(1);
    expect(marked()[0]).toContain(formatGiftPrice(5000, "AUD"));
    fireEvent.click(screen.getByText("Another amount"));
    expect(marked()).toEqual([expect.stringContaining("Another amount")]);
  });

  it("gives the first preset unless the guest picks another", async () => {
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({ navigate: captureNavigation() });

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0]?.body as { amountMinor: number } | undefined)?.amountMinor).toBe(5000);
  });

  it("sends the note and name as null when the guest wrote none", async () => {
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({ navigate: captureNavigation() });

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(calls).toHaveLength(1));
    const body = calls[0]?.body as
      | { message: string | null; displayName: string | null }
      | undefined;
    expect(body?.message).toBeNull();
    expect(body?.displayName).toBeNull();
  });

  it("refuses to send the guest anywhere but Stripe's own checkout", async () => {
    const assign = captureNavigation();
    stubFetch(json({ url: "https://checkout.stripe.com.evil.test/pay/cs_1" }));
    const { container } = renderPanel({ navigate: assign });

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(/Could not reach the payment page/);
    expect(assign).not.toHaveBeenCalled();
  });

  it("says so, and stays put, when a 200 carries no URL", async () => {
    const assign = captureNavigation();
    stubFetch(json({}));
    const { container } = renderPanel({ navigate: assign });

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(/Could not reach the payment page/);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("the amount a guest types", () => {
  it("is converted with the currency's own exponent", async () => {
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({ currency: "JPY", navigate: captureNavigation() });

    fireEvent.click(screen.getByText("Another amount"));
    const input = container.querySelector("[data-gift-money-amount]") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "5000" } });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0]?.body as { amountMinor: number } | undefined)?.amountMinor).toBe(5000);
  });

  it("cannot be submitted at all when the server would refuse it", async () => {
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({ navigate: captureNavigation() });

    fireEvent.click(screen.getByText("Another amount"));
    const input = container.querySelector("[data-gift-money-amount]") as HTMLInputElement;
    const button = screen.getByRole("button", { name: "Continue to payment" }) as HTMLButtonElement;

    for (const value of ["", "0", "-20", "1", "999999999", "abc"]) {
      fireEvent.input(input, { target: { value } });
      expect(button.disabled).toBe(true);
    }
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await Promise.resolve();
    expect(calls).toHaveLength(0);
    fireEvent.input(input, { target: { value: "75" } });
    expect(button.disabled).toBe(false);

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0]?.body as { amountMinor: number } | undefined)?.amountMinor).toBe(7500);
  });
});

describe("when it does not work", () => {
  it("says the couple are not taking money, without blaming the guest", async () => {
    stubFetch(json({ error: "cash_gifts_unavailable" }, 409));
    const refreshList = vi.fn();
    const { container } = renderPanel({ refreshList });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    const said = await screen.findByText("The couple aren’t taking money gifts at the moment.");
    expect(said).toBeTruthy();
    expect(screen.queryByText(FUND_CLOSED)).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(refreshList).not.toHaveBeenCalled();
  });

  it("hands back the way in when the session has lapsed", async () => {
    stubFetch(json({ error: "Unauthorized" }, 401));
    const { container } = renderPanel();
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(/Your invite session has ended/);
    expect(screen.getByRole("link", { name: "Open the invitation" }).getAttribute("href")).toBe(
      INVITE_HREF,
    );
  });

  it("names a wait only when the server named one", () => {
    expect(giftMoneyMessage({ kind: "rate-limited", retryAfterSeconds: 30 })).toContain(
      "30 seconds",
    );
    expect(giftMoneyMessage({ kind: "rate-limited", retryAfterSeconds: null })).toContain(
      "a moment",
    );
  });

  it("has its own words for every outcome, and blames the guest for none of them", () => {
    const messages = [
      giftMoneyMessage({ kind: "unavailable" }),
      giftMoneyMessage({ kind: "signed-out" }),
      giftMoneyMessage({ kind: "invalid" }),
      giftMoneyMessage({ kind: "error" }),
    ];
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) expect(message).not.toMatch(/you (failed|entered|did)/i);
  });

  it("re-enables the button so a guest can try again", async () => {
    stubFetch(json({}, 500));
    const { container } = renderPanel();
    const button = screen.getByRole("button", { name: "Continue to payment" }) as HTMLButtonElement;

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(/Could not reach the payment page/);
    expect(button.disabled).toBe(false);
  });
});

const HONEYMOON: GiftRegistryFund = {
  id: "fund-honeymoon",
  title: "Honeymoon in Kyoto",
  description: "Trains, temples and a very good dinner.",
  imageName: "registry-honeymoon",
  imageCrop: null,
  sortOrder: 0,
};
const HOUSE: GiftRegistryFund = {
  id: "fund-house",
  title: "House deposit",
  description: null,
  imageName: null,
  imageCrop: null,
  sortOrder: 1,
};
const fundImage = (fund: GiftRegistryFund) =>
  fund.imageName === null ? null : `${API}/img/${fund.imageName}`;

describe("giving to a fund", () => {
  it("gives to the fund the guest chose", async () => {
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({
      funds: [HONEYMOON, HOUSE],
      fundImageBase: fundImage,
      navigate: captureNavigation(),
    });

    fireEvent.click(screen.getByRole("radio", { name: /Honeymoon in Kyoto/ }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0]?.body as { itemId: string | null } | undefined)?.itemId).toBe(
      "fund-honeymoon",
    );
  });

  it("shows each fund's name, picture and words, and no figure of its own", () => {
    const { container } = renderPanel({ funds: [HONEYMOON, HOUSE], fundImageBase: fundImage });
    const choice = container.querySelector("[data-gift-money-funds]") as HTMLElement;
    expect(choice.textContent).toContain("Honeymoon in Kyoto");
    expect(choice.textContent).toContain("Trains, temples and a very good dinner.");
    expect(choice.textContent).toContain("House deposit");
    const pictures = [...choice.querySelectorAll("img")];
    expect(pictures).toHaveLength(1);
    expect(pictures[0]?.getAttribute("src")).toContain("registry-honeymoon");
    expect(pictures[0]?.getAttribute("src")).toContain("variant=thumb");
  });

  it("goes back to the couple when the guest changes their mind, and shows which is chosen", async () => {
    const { calls } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({
      funds: [HONEYMOON, HOUSE],
      fundImageBase: fundImage,
      navigate: captureNavigation(),
    });
    const honeymoon = screen.getByRole("radio", { name: /Honeymoon in Kyoto/ }) as HTMLInputElement;
    const general = screen.getByRole("radio", { name: /Wherever they choose/ }) as HTMLInputElement;
    const card = (radio: HTMLInputElement) => radio.closest("label") as HTMLLabelElement;
    const chosen = (radio: HTMLInputElement) => [
      card(radio).classList.contains("border-gold"),
      card(radio).classList.contains("border-border"),
      card(radio).querySelector("[data-gift-choice-mark]") !== null &&
        (card(radio)
          .querySelector("[data-gift-choice-mark]")
          ?.parentElement?.classList.contains("border-gold-ink") ??
          false),
    ];

    expect(general.checked).toBe(true);
    expect(honeymoon.checked).toBe(false);
    expect(chosen(general)).toEqual([true, false, true]);
    expect(chosen(honeymoon)).toEqual([false, true, false]);

    fireEvent.click(honeymoon);
    expect(honeymoon.checked).toBe(true);
    expect(chosen(honeymoon)).toEqual([true, false, true]);
    expect(chosen(general)).toEqual([false, true, false]);

    fireEvent.click(general);
    expect(general.checked).toBe(true);
    expect(chosen(general)).toEqual([true, false, true]);
    expect(chosen(honeymoon)).toEqual([false, true, false]);

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0]?.body as { itemId: string | null } | undefined)?.itemId).toBeNull();
  });

  it("shows funds without pictures when the page has no way to load one", () => {
    const { container } = renderPanel({ funds: [HONEYMOON] });
    const choice = container.querySelector("[data-gift-money-funds]") as HTMLElement;
    expect(choice.textContent).toContain("Honeymoon in Kyoto");
    expect(choice.querySelector("img")).toBeNull();
  });

  it("says a fund has closed even on a page that offers no fresh list", async () => {
    stubFetch(json({ error: "fund_unavailable" }, 409));
    const { container } = renderPanel({ funds: [HONEYMOON] });
    fireEvent.click(screen.getByRole("radio", { name: /Honeymoon in Kyoto/ }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    const toast = (await screen.findByText(FUND_CLOSED)).closest(".ui-toast") as HTMLElement;
    expect(toast.querySelector(".ui-toast__action")).toBeNull();
    expect(toast.querySelector(".ui-toast__close")).toBeTruthy();
  });

  it("offers no choice of fund when the couple have none", () => {
    const { container } = renderPanel();
    expect(container.querySelector("[data-gift-money-funds]")).toBeNull();
  });

  it("says a closed fund has closed in a toast, and reads the list again only on Refresh", async () => {
    const refreshList = vi.fn();
    const assign = captureNavigation();
    const [funds, setFunds] = createSignal<readonly GiftRegistryFund[]>([HONEYMOON, HOUSE]);
    stubFetch(json({ error: "fund_unavailable" }, 409));
    const { container } = render(() => (
      <>
        <GiftMoneyPanel
          apiUrl={API}
          slug={SLUG}
          currency="AUD"
          inviteHref={INVITE_HREF}
          funds={funds()}
          fundImageBase={fundImage}
          refreshList={refreshList}
          navigate={assign}
        />
        <Toaster />
      </>
    ));

    fireEvent.click(screen.getByRole("radio", { name: /Honeymoon in Kyoto/ }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    const toast = (await screen.findByText(FUND_CLOSED)).closest(".ui-toast") as HTMLElement;
    expect(toast.getAttribute("role")).toBe("alert");
    expect(container.querySelector("[data-gift-money-status]")?.textContent).toBe("");
    expect(assign).not.toHaveBeenCalled();
    expect(refreshList).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refreshList).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText(FUND_CLOSED)).toBeNull());

    setFunds([HOUSE]);
    await waitFor(() =>
      expect(
        (screen.getByRole("radio", { name: /Wherever they choose/ }) as HTMLInputElement).checked,
      ).toBe(true),
    );
  });

  it("takes the closed-fund toast away when the guest tries again", async () => {
    const { mock } = stubFetch(json({ error: "fund_unavailable" }, 409));
    const { container } = renderPanel({ funds: [HONEYMOON, HOUSE], refreshList: vi.fn() });
    fireEvent.click(screen.getByRole("radio", { name: /Honeymoon in Kyoto/ }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await screen.findByText(FUND_CLOSED);

    mock.mockImplementation(async () => json({ error: "cash_gifts_unavailable" }, 409));
    fireEvent.click(screen.getByRole("radio", { name: /Wherever they choose/ }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await screen.findByText("The couple aren’t taking money gifts at the moment.");
    await waitFor(() => expect(screen.queryByText(FUND_CLOSED)).toBeNull());
  });
});

const ESPRESSO: GiftRegistryFund = {
  id: "group-espresso",
  title: "Espresso machine",
  description: "For slow Sunday mornings.",
  imageName: null,
  imageCrop: null,
  sortOrder: 2,
  groupGift: true,
};

describe("giving towards a group gift", () => {
  it("says it is a group gift the couple buy, and shows no figure of it", () => {
    const { container } = renderPanel({ funds: [HONEYMOON, ESPRESSO] });
    const row = container.querySelector(`[data-gift-money-fund="${ESPRESSO.id}"]`) as HTMLElement;

    expect(row.textContent).toContain("Group gift");
    expect(row.textContent).toContain("Espresso machine");
    expect(row.textContent).toContain(
      "Guests give towards it together, and the couple buy it with what comes in.",
    );
    expect(row.textContent).not.toMatch(/\d|\$/);
    const fund = container.querySelector(`[data-gift-money-fund="${HONEYMOON.id}"]`) as HTMLElement;
    expect(fund.textContent).not.toContain("Group gift");
    expect(fund.textContent).not.toContain("Guests give towards it together");
  });

  it("says the group gift has closed, in its own words", async () => {
    stubFetch(json({ error: "fund_unavailable" }, 409));
    const { container } = renderPanel({ funds: [HONEYMOON, ESPRESSO] });
    fireEvent.click(screen.getByRole("radio", { name: /Espresso machine/ }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    expect(await screen.findByText("This group gift is no longer available.")).toBeTruthy();
    expect(screen.queryByText(FUND_CLOSED)).toBeNull();
  });

  it("says a plain fund has closed in the fund's words, beside a group gift", async () => {
    stubFetch(json({ error: "fund_unavailable" }, 409));
    const { container } = renderPanel({ funds: [HONEYMOON, ESPRESSO] });
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(HONEYMOON.title) }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    expect(await screen.findByText(FUND_CLOSED)).toBeTruthy();
    expect(screen.queryByText("This group gift is no longer available.")).toBeNull();
  });
});

describe("in the organiser's preview", () => {
  it("shows the panel a guest would see, and sends nothing", async () => {
    const assign = captureNavigation();
    const { mock } = stubFetch(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const { container } = renderPanel({ preview: true, navigate: assign });

    const button = screen.getByRole("button", { name: "Continue to payment" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await Promise.resolve();
    expect(mock).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("names the preview when a stale page is refused", () => {
    expect(giftMoneyMessage({ kind: "preview" })).toMatch(/^Preview mode\./);
  });
});

describe("what the panel promises", () => {
  it("says where the guest is going and who reads what they wrote", () => {
    const { container } = renderPanel();
    const text = container.textContent ?? "";
    expect(text).toContain("Stripe");
    expect(text).toMatch(/never to the other guests/i);
  });
});

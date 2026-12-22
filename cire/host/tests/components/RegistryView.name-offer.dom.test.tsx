import { AuthExpiredError } from "@shared/rp-auth";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RegistryView from "../../src/components/RegistryView";
import {
  __resetRegistryCache,
  type RegistryItem,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, redirectToLogin: () => redirectToLogin() };
});

const PAN = "https://shop.example/pan";
const TITLE = "Copper pan | Free delivery | Big Shop";
const OFFER = /^Use the page’s title/;

const item = (over: Partial<RegistryItem> = {}): RegistryItem => ({
  id: "a",
  weddingId: "wed_1",
  kind: "product",
  title: "Copper pan",
  description: null,
  imageKey: null,
  imageCrop: null,
  externalUrl: PAN,
  priceMinor: null,
  quantityWanted: 1,
  quantityClaimed: 0,
  allowPartial: false,
  targetMinor: null,
  category: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const snapshot = (items: RegistryItem[] = []): RegistrySnapshot => ({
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
    moneyGiftsBlockedBy: null,
    stripeAccountGeneration: null,
    updatedAt: null,
  },
  items,
  gifts: [],
  giftsHasMore: false,
  giftSummary: null,
  currency: "AUD",
  contributionsPrimaryMinor: 0,
  contributionsOtherCurrencyCount: 0,
  takesPayments: true,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const titled = (title: string | null, images: string[] = ["https://shop.example/a.jpg"]) =>
  json({ title, siteName: "Big Shop", images });

let answer: (link: string) => Response | Promise<Response>;

const asked = () =>
  authFetch.mock.calls
    .filter(
      ([url, init]) =>
        String(url).endsWith("/registry/link-preview") && (init as RequestInit).method === "POST",
    )
    .map(([, init]) => (JSON.parse(String((init as RequestInit).body)) as { url: string }).url);

const added = () =>
  authFetch.mock.calls
    .filter(([url, init]) => String(url).endsWith("/items") && (init as RequestInit)?.method)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { title: string });

function open(items: RegistryItem[] = []) {
  setCachedRegistry("wed_1", snapshot(items));
  return render(() => (
    <RegistryView weddingId="wed_1" weddingSlug="wed-1" view="list" canEdit={true} />
  ));
}

const nameBox = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Gift" });
const nameBoxes = () =>
  screen.getAllByRole<HTMLInputElement>("textbox", { name: "Gift" }).map((box) => box.value);
const linkBox = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Link (optional)" });
const type = (box: HTMLElement, value: string) => fireEvent.input(box, { target: { value } });
const leave = (box: HTMLElement) => {
  fireEvent.blur(box);
  fireEvent.focusOut(box);
};
const giveLink = (value = PAN) => {
  type(linkBox(), value);
  leave(linkBox());
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  __resetRegistryCache();
  redirectToLogin.mockReset();
  answer = () => titled(TITLE);
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/registry/link-preview")) {
      return answer((JSON.parse(String(init!.body)) as { url: string }).url);
    }
    if (url.endsWith("/items")) {
      const sent = JSON.parse(String(init!.body)) as Partial<RegistryItem>;
      return json({ item: item({ ...sent, id: "new" }) });
    }
    return new Response(new Blob(["x"]), { status: 200 });
  });
});

afterEach(cleanup);

describe("the linked page's title, offered as the gift's name", () => {
  it("asks once, when the host leaves the link, and offers the title without filling it in", async () => {
    open();
    for (const part of ["https://s", "https://shop.example", PAN]) type(linkBox(), part);
    await settled();
    expect(asked()).toEqual([]);

    leave(linkBox());
    const offer = await screen.findByRole("button", { name: OFFER });
    expect(offer).toHaveTextContent(TITLE);
    expect(screen.getByText(`The page’s title is “${TITLE}”.`)).toHaveAttribute(
      "aria-live",
      "polite",
    );
    expect(nameBox().value).toBe("");

    leave(linkBox());
    leave(nameBox());
    await settled();
    expect(asked()).toEqual([PAN]);

    fireEvent.click(screen.getByRole("button", { name: "Add gift" }));
    await settled();
    expect(added()).toEqual([]);
  });

  it("fills the name on a press, puts the caret at its end, and saves nothing by itself", async () => {
    open();
    giveLink();
    fireEvent.click(await screen.findByRole("button", { name: OFFER }));

    await waitFor(() => expect(nameBox().value).toBe(TITLE));
    expect(nameBox()).toHaveFocus();
    expect(nameBox().selectionStart).toBe(TITLE.length);
    expect(screen.queryByRole("button", { name: OFFER })).toBeNull();
    expect(added()).toEqual([]);

    type(nameBox(), "Copper pan");
    fireEvent.click(screen.getByRole("button", { name: "Add gift" }));
    await waitFor(() => expect(added()).toMatchObject([{ title: "Copper pan", externalUrl: PAN }]));
  });

  it("asks for nothing and offers nothing while a name is typed", async () => {
    open();
    type(nameBox(), "Our pan");
    giveLink();
    leave(nameBox());
    await settled();
    expect(asked()).toEqual([]);
    expect(screen.queryByRole("button", { name: OFFER })).toBeNull();

    type(nameBox(), "  ");
    leave(nameBox());
    expect(await screen.findByRole("button", { name: OFFER })).toBeInTheDocument();
    expect(asked()).toEqual([PAN]);
  });

  it("leaves a name typed while the page is being read alone", async () => {
    let reply: (res: Response) => void = () => {};
    answer = () => new Promise((resolve) => (reply = resolve));
    open();
    giveLink();
    type(nameBox(), "Our pan");
    reply(titled(TITLE));
    await settled();
    expect(nameBox().value).toBe("Our pan");
    expect(screen.queryByRole("button", { name: OFFER })).toBeNull();
  });

  it("shows no title for a link the host has since changed", async () => {
    const replies = new Map<string, (res: Response) => void>();
    answer = (link) => new Promise((resolve) => replies.set(link, resolve));
    open();
    giveLink();
    giveLink("https://shop.example/kettle");
    replies.get(PAN)!(titled(TITLE));
    await settled();
    expect(screen.queryByRole("button", { name: OFFER })).toBeNull();

    replies.get("https://shop.example/kettle")!(titled("Kettle"));
    expect(await screen.findByRole("button", { name: OFFER })).toHaveTextContent("Kettle");
    type(linkBox(), "https://shop.example/kettl");
    await waitFor(() => expect(screen.queryByRole("button", { name: OFFER })).toBeNull());
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["a page with no title", () => titled(null)],
    ["a title of spaces", () => titled(" \u200b ")],
    ["a page with no picture", () => json({ error: "no_images_found" }, 422)],
    ["a refused link", () => json({ error: "blocked_url" }, 400)],
    ["something that is not a page", () => json({ error: "unsupported_content_type" }, 415)],
    ["too many links at once", () => json({ error: "rate_limited" }, 429)],
    ["a shop that is down", () => json({ error: "preview_fetch_failed" }, 502)],
    ["a session that has ended", () => json({ error: "unauthorised" }, 401)],
    ["an expired sign-in", () => Promise.reject(new AuthExpiredError())],
    ["no network", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("offers nothing and blocks nothing after %s", async (_, reply) => {
    answer = reply;
    open();
    giveLink();
    await waitFor(() => expect(asked()).toEqual([PAN]));
    await settled();
    expect(screen.queryByRole("button", { name: OFFER })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/The page’s title is/)).toBeNull();
    expect(redirectToLogin).not.toHaveBeenCalled();
    leave(linkBox());
    leave(nameBox());
    await settled();
    expect(asked()).toEqual([PAN]);

    type(nameBox(), "Copper pan");
    fireEvent.click(screen.getByRole("button", { name: "Add gift" }));
    await waitFor(() => expect(added()).toMatchObject([{ title: "Copper pan", externalUrl: PAN }]));
  });

  it.each(["shop.example/pan", "http://shop.example/pan", "https://", "javascript:alert(1)"])(
    "does not send %s, which is no full https address",
    async (link) => {
      open();
      giveLink(link);
      leave(nameBox());
      await settled();
      expect(asked()).toEqual([]);
    },
  );

  it("draws the title as text, without marks that turn it round, and no longer than a name may be", async () => {
    const markup = "<img src=x onerror=alert(1)>";
    answer = () => titled(`${markup}\u202e ${"é".repeat(300)}`);
    const { container } = open();
    giveLink();
    fireEvent.click(await screen.findByRole("button", { name: OFFER }));
    await waitFor(() => expect(nameBox().value).toHaveLength(200));
    expect(nameBox().value.startsWith(`${markup} é`)).toBe(true);
    expect(container.querySelector("img")).toBeNull();
  });

  it("offers nothing for a cash fund or a group gift", async () => {
    open();
    giveLink();
    await screen.findByRole("button", { name: OFFER });
    for (const kind of ["A cash fund", "A group gift"]) {
      fireEvent.click(screen.getByRole("radio", { name: kind }));
      await waitFor(() => expect(screen.queryByRole("button", { name: OFFER })).toBeNull());
    }
  });

  it("offers it in the edit form once the name is cleared", async () => {
    const { container } = open([item({ title: "Pan" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Pan" }));
    const editor = within(container.querySelectorAll("form")[1]!);
    const name = editor.getByRole<HTMLInputElement>("textbox", { name: "Gift" });
    leave(name);
    leave(editor.getByRole("textbox", { name: "Link" }));
    await settled();
    expect(asked()).toEqual([]);

    type(name, "");
    leave(name);
    fireEvent.click(await editor.findByRole("button", { name: OFFER }));
    await waitFor(() => expect(name.value).toBe(TITLE));
    expect(name).toHaveFocus();
    expect(asked()).toEqual([PAN]);
    expect(nameBoxes()).toEqual(["", TITLE]);

    const kettle = "https://shop.example/kettle";
    answer = () => titled("Kettle");
    type(name, "");
    const link = editor.getByRole("textbox", { name: "Link" });
    type(link, kettle);
    leave(link);
    await waitFor(() =>
      expect(editor.getByRole("button", { name: OFFER })).toHaveTextContent("Kettle"),
    );
    expect(asked()).toEqual([PAN, kettle]);
  });
});

describe("one link, one request, for the name and the pictures", () => {
  const findPictures = (link = PAN) => {
    if (!screen.queryByRole("textbox", { name: "Shop link" })) {
      fireEvent.click(screen.getByRole("button", { name: "Use a shop link" }));
    }
    type(screen.getByRole("textbox", { name: "Shop link" }), link);
    fireEvent.click(screen.getByRole("button", { name: "Find pictures" }));
  };

  it("gives the pictures what the name already read", async () => {
    open();
    giveLink();
    await screen.findByRole("button", { name: OFFER });
    findPictures(` ${PAN}#reviews `);
    expect(await screen.findByRole("radio", { name: /^Picture 1 of 1/ })).toBeInTheDocument();
    expect(asked()).toEqual([PAN]);
  });

  it("joins a read that is still under way", async () => {
    let reply: (res: Response) => void = () => {};
    answer = () => new Promise((resolve) => (reply = resolve));
    open();
    giveLink();
    findPictures();
    await settled();
    reply(titled(TITLE));
    expect(await screen.findByRole("radio", { name: /^Picture 1 of 1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: OFFER })).toBeInTheDocument();
    expect(asked()).toEqual([PAN]);
  });

  it("gives the name what the pictures already read", async () => {
    open();
    findPictures();
    await screen.findByRole("radio", { name: /^Picture 1 of 1/ });
    expect(screen.queryByRole("button", { name: OFFER })).toBeNull();
    giveLink();
    expect(await screen.findByRole("button", { name: OFFER })).toHaveTextContent(TITLE);
    expect(asked()).toEqual([PAN]);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["a shop was down", () => json({ error: "preview_fetch_failed" }, 502)],
    ["there was no network", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("asks again on a press after %s, then keeps the title it reads", async (_, reply) => {
    answer = reply;
    open();
    giveLink();
    await waitFor(() => expect(asked()).toHaveLength(1));
    await settled();
    answer = () => titled(TITLE);
    findPictures();
    expect(await screen.findByRole("button", { name: OFFER })).toHaveTextContent(TITLE);
    expect(asked()).toEqual([PAN, PAN]);

    findPictures();
    expect(await screen.findByRole("radio", { name: /^Picture 1 of 1/ })).toBeInTheDocument();
    expect(asked()).toEqual([PAN, PAN]);
  });

  it("does not ask again for a link that was refused, and still says so", async () => {
    answer = () => json({ error: "blocked_url" }, 400);
    open();
    giveLink();
    await waitFor(() => expect(asked()).toHaveLength(1));
    await settled();
    findPictures();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That link can't be opened from here.",
    );
    expect(asked()).toEqual([PAN]);
  });
});

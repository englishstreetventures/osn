import { resetToasts, toast, Toaster, toasts } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_1" }),
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import {
  __resetRegistryCache,
  type RegistryItem,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import { cssPx, frames, onTop, panelTo, rect, viewBar } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
import { resetViewCaches } from "../test-support/view-caches";

const REM = 16;
const root = document.documentElement;
const WIDE = 1280;
const NARROW = 700;

const gift = (id: string, title: string, sortOrder: number, more: Partial<RegistryItem> = {}) =>
  ({
    id,
    weddingId: "wed_1",
    kind: "product",
    title,
    description: null,
    imageKey: null,
    imageCrop: null,
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 1,
    quantityClaimed: 0,
    allowPartial: false,
    targetMinor: null,
    category: null,
    sortOrder,
    createdAt: 1,
    updatedAt: 1,
    ...more,
  }) satisfies RegistryItem;

const FEW = [
  gift("a", "Copper pan", 0),
  gift("b", "Wine fridge", 1),
  gift("c", "Kettle", 2),
  gift("d", "Linen", 3),
];

const snapshotOf = (items: RegistryItem[]): RegistrySnapshot => ({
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

interface Write {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

let held: RegistryItem[] = [];
let writes: Write[] = [];
let refuse: ((write: Write) => Response | undefined) | null = null;
let mayAnswer: Promise<void> = Promise.resolve();

function holdWrites() {
  let land = () => {};
  mayAnswer = new Promise((done) => (land = done));
  return () => {
    mayAnswer = Promise.resolve();
    land();
  };
}

async function answerWrite(write: Write): Promise<Response> {
  writes.push(write);
  await mayAnswer;
  const refused = refuse?.(write);
  if (refused) return refused;
  if (write.path.endsWith("/reorder")) return json({ ok: true });
  const id = write.path.split("/").at(-1)!;
  if (write.method === "DELETE") {
    held = held.filter((item) => item.id !== id);
    return json({ ok: true });
  }
  if (write.method === "PATCH") {
    const item = { ...held.find((one) => one.id === id)!, ...write.body };
    held = held.map((one) => (one.id === id ? item : one));
    return json({ item });
  }
  const item = gift(`new_${held.length}`, String(write.body.title), held.length);
  held = [...held, item];
  return json({ item }, 201);
}

const [canEdit, setCanEdit] = createSignal(true);

async function open(width: number, height: number, items: RegistryItem[] = FEW) {
  await page.viewport(width, height);
  if (width < 600) usePhoneScrollbar();
  held = items;
  routeFetch(authFetch, {});
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (!path.includes("/registry")) return routed(input, init);
    if (init?.method) {
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      return answerWrite({ method: init.method, path, body });
    }
    return json(snapshotOf(held));
  });
  renderOrganiserPage({
    module: "registry",
    sub: "list",
    get canEdit() {
      return canEdit();
    },
  });
  render(() => <Toaster position="bottom-right" topLayer />);
  await screen.findByText(items[0]!.title);
  await frames(3);
}

afterEach(async () => {
  resetToasts();
  cleanup();
  authFetch.mockReset();
  __resetRegistryCache();
  resetViewCaches();
  root.removeAttribute("style");
  setCanEdit(true);
  writes = [];
  refuse = null;
  mayAnswer = Promise.resolve();
  window.scrollTo(0, 0);
  await commands.emulateMedia({ media: null });
});

const column = () => screen.queryByRole("complementary", { name: "Add and edit gifts" });
const list = () => screen.getByTestId("registry-items");
const rows = () => [...list().querySelectorAll<HTMLElement>(":scope > li")];
const names = () =>
  rows().map((row) =>
    row.querySelector("button[aria-label^='Edit ']")!.getAttribute("aria-label")!.slice(5),
  );
const rowOf = (title: string) => editButton(title).closest<HTMLElement>("li")!;
const addForm = () => screen.queryByRole("form", { name: "Add a gift" });
const editForm = (title: string) => screen.queryByRole("form", { name: `Edit ${title}` });
const editButton = (title: string) => screen.getByRole("button", { name: `Edit ${title}` });
const removeButton = (title: string) => screen.getByRole("button", { name: `Remove ${title}` });
const barButton = () => within(viewBar()).queryByRole("button", { name: "Add a gift" });
const fieldIn = (form: HTMLElement | null, label: string | RegExp) =>
  within(form!).getByLabelText<HTMLInputElement>(label);
const newName = () => fieldIn(addForm(), "Gift");
const nameOf = (title: string) => fieldIn(editForm(title), "Gift");

async function resize(width: number, height = 800) {
  await page.viewport(width, height);
  await frames(20);
}

const barFoot = () => cssPx("calc(var(--chrome-h) + var(--bar-h, 0px))", viewBar());
const inView = (el: Element) => rect(el).top >= barFoot() - 1 && rect(el).bottom <= innerHeight;

async function typeInto(field: HTMLInputElement, words: string, at: number) {
  await userEvent.fill(field, words);
  field.focus();
  field.setSelectionRange(at, at);
}

const press = async (button: HTMLElement) => {
  button.focus();
  await userEvent.keyboard("{Enter}");
};

describe("the form that adds a gift", () => {
  it("stands beside the gifts from 48rem of panel, and behind a button below it", async () => {
    await open(WIDE, 800);
    await panelTo(48 * REM);
    expect(column()!.contains(addForm())).toBe(true);
    expect(rect(column()!).left).toBeGreaterThanOrEqual(rect(list()).right);
    expect(barButton()).toBeNull();
    expect(within(column()!).queryByRole("button", { name: "Close" })).toBeNull();
    await panelTo(48 * REM - 1);
    expect([column(), addForm()]).toEqual([null, null]);
    expect(barButton()).toBeVisible();
  });

  it("leaves no gap over the gifts while it is closed", async () => {
    await open(390, 844);
    const gap = rect(list()).top - rect(viewBar()).bottom;
    setCanEdit(false);
    await frames(3);
    expect(rect(list()).top - rect(viewBar()).bottom).toBeCloseTo(gap, 0);
  });

  it("opens on screen from anywhere in the list, and closes back to its button", async () => {
    const many = Array.from({ length: 40 }, (_, i) => gift(`g${i}`, `Gift number ${i}`, i));
    await open(390, 844, many);
    window.scrollTo(0, 2000);
    await frames(3);
    await userEvent.click(barButton()!);
    await frames(20);
    const heading = screen.getByRole("heading", { name: "Add a gift" });
    expect(document.activeElement).toBe(heading);
    expect(inView(heading)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await frames(3);
    expect(addForm()).toBeNull();
    expect(document.activeElement).toBe(barButton());
  });

  it("clears for the next gift, and stays open", async () => {
    await open(NARROW, 800);
    await userEvent.click(barButton()!);
    await userEvent.fill(newName(), "Teapot");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(names()).toContain("Teapot"));
    expect(newName().value).toBe("");
    expect(document.activeElement).toBe(newName());
  });

  it("keeps what was typed through Close", async () => {
    await open(NARROW, 800);
    await userEvent.click(barButton()!);
    await userEvent.fill(newName(), "Teapot");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(addForm()).toBeNull();
    await userEvent.click(barButton()!);
    expect(newName().value).toBe("Teapot");
  });

  it("keeps what was typed while another gift is open in its place", async () => {
    await open(WIDE, 800);
    await userEvent.fill(newName(), "Teapot");
    await userEvent.click(editButton("Kettle"));
    expect(addForm()).toBeNull();
    await userEvent.click(within(column()!).getByRole("button", { name: "Close" }));
    expect(newName().value).toBe("Teapot");
  });
});

const FOLDS = [
  ["closing", WIDE, NARROW],
  ["opening", NARROW, WIDE],
] as const;

describe.each(FOLDS)("a phone %s", (_, from, to) => {
  const beside = (width: number) => width === WIDE;

  it("keeps a new gift's words, the place in them and the keyboard", async () => {
    await open(from, 800);
    if (!beside(from)) await userEvent.click(barButton()!);
    const field = newName();
    await typeInto(field, "Copper", 3);
    await resize(to);
    expect(newName()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(column()?.contains(field) ?? false).toBe(beside(to));
    expect(inView(field)).toBe(true);
    await userEvent.keyboard("!");
    expect(field.value).toBe("Cop!per");
  });

  it("keeps an open gift's words, the place in them and the keyboard", async () => {
    await open(from, 800);
    await userEvent.click(editButton("Kettle"));
    const field = nameOf("Kettle");
    await typeInto(field, "Kettle, blue", 6);
    await resize(to);
    expect(nameOf("Kettle")).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(column()?.contains(field) ?? false).toBe(beside(to));
    expect(rowOf("Kettle").contains(field)).toBe(!beside(to));
    await userEvent.keyboard("!");
    expect(field.value).toBe("Kettle!, blue");
  });
});

describe("a phone closing far down a long list", () => {
  const MANY = Array.from({ length: 40 }, (_, i) => gift(`g${i}`, `Gift number ${i}`, i));

  it.each([
    ["the add form", newName, () => {}],
    [
      "an open gift's form",
      () => nameOf("Gift number 20"),
      () => userEvent.click(editButton("Gift number 20")),
    ],
  ])("keeps the field being typed in on screen, in %s", async (_, field, start) => {
    await open(WIDE, 800, MANY);
    window.scrollTo(0, 1200);
    await frames(3);
    await start();
    await typeInto(field(), "Teapot", 3);
    await frames(3);
    await resize(382, 580);
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("Teapot");
    expect(inView(field())).toBe(true);
    expect(onTop(field())).toBe(true);
  });
});

describe("a phone closing on a form nobody is in", () => {
  it("leaves the form open with something typed in it", async () => {
    await open(WIDE, 800);
    await userEvent.fill(newName(), "Teapot");
    newName().blur();
    await resize(NARROW);
    expect(newName().value).toBe("Teapot");
  });

  it("counts a picture's link as something typed", async () => {
    await open(WIDE, 800);
    await userEvent.click(within(addForm()!).getByRole("button", { name: "Use a shop link" }));
    const link = fieldIn(addForm(), "Shop link");
    await userEvent.fill(link, "https://shop.example/teapot");
    link.blur();
    await resize(NARROW);
    expect(fieldIn(addForm(), "Shop link").value).toBe("https://shop.example/teapot");
  });

  it("counts a picture still on its way as something typed", async () => {
    await open(WIDE, 800);
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation((input: unknown, init?: RequestInit) =>
      String(input).endsWith("/registry/image")
        ? new Promise<Response>(() => {})
        : routed(input, init),
    );
    await userEvent.click(within(addForm()!).getByRole("button", { name: "Upload a photo" }));
    const picker = fieldIn(addForm(), "Photo to upload");
    await userEvent.upload(picker, new File(["x"], "teapot.png", { type: "image/png" }));
    await waitFor(() => expect(picker).toBeDisabled());
    await resize(NARROW);
    expect(addForm()).toBeVisible();
  });

  it("puts an empty one behind its button", async () => {
    await open(WIDE, 800);
    await resize(NARROW);
    expect(addForm()).toBeNull();
    expect(barButton()).toBeVisible();
  });
});

describe("editing a gift", () => {
  it("opens beside the list, which holds still, and leaves the pointer's focus", async () => {
    await open(WIDE, 800);
    const tops = rows().map((row) => rect(row).top);
    await userEvent.click(editButton("Wine fridge"));
    await frames(20);
    expect(column()!.contains(editForm("Wine fridge"))).toBe(true);
    expect(screen.getAllByRole("form")).toHaveLength(1);
    expect(rows().map((row) => rect(row).top)).toEqual(tops);
    expect(document.activeElement).toBe(editButton("Wine fridge"));
  });

  it("marks the gift that is open beside the list, and no other", async () => {
    await open(WIDE, 800);
    const plain = getComputedStyle(rowOf("Linen")).backgroundColor;
    await userEvent.click(editButton("Kettle"));
    await frames(20);
    const probe = document.createElement("div");
    probe.className = "bg-brand-wash";
    list().append(probe);
    const wash = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const shades = rows().map((row) => getComputedStyle(row).backgroundColor);
    expect(wash).not.toBe(plain);
    expect(shades).toEqual([plain, plain, wash, plain]);
  });

  it.each(["Close", "Cancel"])("goes back to the gift from the keyboard by %s", async (name) => {
    await open(WIDE, 800);
    await press(editButton("Wine fridge"));
    expect(document.activeElement).toBe(
      within(column()!).getByRole("heading", { name: "Wine fridge" }),
    );
    await press(within(column()!).getByRole("button", { name }));
    expect(document.activeElement).toBe(editButton("Wine fridge"));
    expect(addForm()).toBeVisible();
  });

  it("stands under its gift where there is no column, apart from an open add form", async () => {
    await open(NARROW, 800);
    await userEvent.click(barButton()!);
    await press(editButton("Kettle"));
    await frames(20);
    expect(rowOf("Kettle").contains(editForm("Kettle"))).toBe(true);
    expect(document.activeElement).toBe(editButton("Kettle"));
  });

  it.each([WIDE, NARROW])("saves, and goes back to the same gift, at %ipx", async (width) => {
    await open(width, 800);
    const row = rowOf("Kettle");
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(names()).toContain("Blue kettle"));
    await frames(20);
    expect(screen.queryByRole("form", { name: /^Edit/ })).toBeNull();
    expect(rowOf("Blue kettle")).toBe(row);
    expect(document.activeElement).toBe(editButton("Blue kettle"));
  });

  it.each([WIDE, NARROW])("keeps the words when the list is read again, at %ipx", async (width) => {
    await open(width, 800);
    await userEvent.click(editButton("Kettle"));
    const field = nameOf("Kettle");
    await typeInto(field, "Kettle, blue", 6);
    setCachedRegistry(
      "wed_1",
      snapshotOf(FEW.with(2, gift("c", "Kettle", 2, { quantityClaimed: 1 }))),
    );
    await waitFor(() => expect(rowOf("Kettle")).toMatchTextContent("1 of 1 claimed"));
    expect(document.activeElement).toBe(field);
    expect([field.value, field.selectionStart]).toEqual(["Kettle, blue", 6]);
  });
});

describe("a gift being saved", () => {
  async function saving() {
    await open(WIDE, 800);
    const land = holdWrites();
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    return land;
  }

  it("keeps its form open for what is typed meanwhile", async () => {
    const land = await saving();
    await userEvent.fill(nameOf("Kettle"), "Blue enamel kettle");
    land();
    await waitFor(() => expect(names()).toContain("Blue kettle"));
    await frames(3);
    expect(nameOf("Blue kettle").value).toBe("Blue enamel kettle");
  });

  it("keeps its form open for a picture's link typed meanwhile", async () => {
    const land = await saving();
    const form = editForm("Kettle")!;
    await userEvent.click(within(form).getByRole("button", { name: "Use a shop link" }));
    await userEvent.fill(fieldIn(form, "Shop link"), "https://shop.example/kettle");
    land();
    await waitFor(() => expect(names()).toContain("Blue kettle"));
    await frames(3);
    const link = fieldIn(editForm("Blue kettle"), "Shop link");
    expect(link.value).toBe("https://shop.example/kettle");
  });

  it("leaves the keyboard in the add form when it lands", async () => {
    await open(NARROW, 800);
    await userEvent.click(barButton()!);
    const land = holdWrites();
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await typeInto(newName(), "Teapot", 3);
    land();
    await waitFor(() => expect(names()).toContain("Blue kettle"));
    await waitFor(() => expect(editForm("Blue kettle")).toBeNull());
    expect(document.activeElement).toBe(newName());
    expect([newName().value, newName().selectionStart]).toEqual(["Teapot", 3]);
  });

  it("is not called lost when the right to edit goes first", async () => {
    const land = await saving();
    setCanEdit(false);
    await waitFor(() => expect(column()).toBeNull());
    land();
    await waitFor(() => expect(screen.getByText("Blue kettle")).toBeVisible());
    expect(toasts()).toEqual([]);
  });
});

describe("a refusal", () => {
  const refusal = () => screen.getByRole("alert");
  const notHttps = () => json({ error: "invalid_body" }, 400);

  it("of a new gift gives its words back, and says why in its form", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "POST" ? notHttps() : undefined);
    await userEvent.fill(newName(), "Teapot");
    await userEvent.fill(fieldIn(addForm(), /^Price/), "45");
    await userEvent.fill(fieldIn(addForm(), /^Link/), "http://shop.example");
    await userEvent.click(within(addForm()!).getByRole("button", { name: "Add gift" }));
    await waitFor(() => expect(addForm()!.contains(refusal())).toBe(true));
    expect(onTop(refusal())).toBe(true);
    expect([
      newName().value,
      fieldIn(addForm(), /^Price/).value,
      fieldIn(addForm(), /^Link/).value,
    ]).toEqual(["Teapot", "45", "http://shop.example"]);
  });

  it("of a new gift leaves the next one being typed, and names the gift it is about", async () => {
    await open(WIDE, 800);
    const land = holdWrites();
    refuse = ({ method }) => (method === "POST" ? json({}, 500) : undefined);
    await userEvent.fill(newName(), "Teapot");
    await userEvent.keyboard("{Enter}");
    await userEvent.fill(newName(), "Toaster");
    land();
    await waitFor(() => expect(refusal()).toMatchTextContent("Teapot"));
    expect(newName().value).toBe("Toaster");
    expect(document.activeElement).toBe(newName());
  });

  it("of a new gift whose form has gone says so at the top, and its words wait in it", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "POST" ? json({}, 409) : undefined);
    const land = holdWrites();
    await userEvent.fill(newName(), "Teapot");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(editButton("Kettle"));
    land();
    const notice = await screen.findByRole("alert");
    expect(notice).toMatchTextContent("Teapot");
    expect(rect(notice).bottom).toBeLessThanOrEqual(rect(list()).top);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(newName().value).toBe("Teapot");
  });

  it.each([WIDE, NARROW])("of a save keeps the form and its words, at %ipx", async (width) => {
    await open(width, 800);
    refuse = ({ method }) => (method === "PATCH" ? json({}, 500) : undefined);
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(editForm("Kettle")!.contains(refusal())).toBe(true));
    await frames(20);
    expect(onTop(refusal())).toBe(true);
    expect(nameOf("Kettle").value).toBe("Blue kettle");
    expect(within(editForm("Kettle")!).getByRole("button", { name: "Save" })).toBeVisible();
  });

  it("of a save whose form was closed says so at the top, by the gift's name", async () => {
    await open(WIDE, 800);
    const land = holdWrites();
    refuse = ({ method }) => (method === "PATCH" ? json({}, 500) : undefined);
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(column()!).getByRole("button", { name: "Close" }));
    await userEvent.fill(newName(), "Teapot");
    land();
    await waitFor(() => expect(refusal()).toMatchTextContent("Kettle"));
    expect(column()!.contains(refusal())).toBe(false);
    expect(newName().value).toBe("Teapot");
    expect(document.activeElement).toBe(newName());
  });

  it("goes from the add form as soon as the gift is sent again", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "POST" ? notHttps() : undefined);
    await userEvent.fill(newName(), "Teapot");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(refusal()).toBeVisible());
    refuse = null;
    const land = holdWrites();
    newName().focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();
    land();
    await waitFor(() => expect(names()).toContain("Teapot"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes from an open gift as soon as it is saved again", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "PATCH" ? json({}, 500) : undefined);
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(refusal()).toBeVisible());
    refuse = null;
    const land = holdWrites();
    nameOf("Kettle").focus();
    await userEvent.keyboard("{Enter}");
    expect(within(editForm("Kettle")!).queryByRole("alert")).toBeNull();
    land();
    await waitFor(() => expect(names()).toContain("Blue kettle"));
  });

  it("goes from the top of the page with the next gift that is sent", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "POST" ? json({}, 409) : undefined);
    const land = holdWrites();
    await userEvent.fill(newName(), "Teapot");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(editButton("Kettle"));
    land();
    await waitFor(() => expect(refusal()).toMatchTextContent("Teapot"));
    refuse = null;
    await userEvent.click(within(column()!).getByRole("button", { name: "Close" }));
    newName().focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(names()).toContain("Teapot"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("of a cash fund gives the fund back, though a gift was turned to meanwhile", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "POST" ? json({}, 500) : undefined);
    const land = holdWrites();
    const kind = (name: string) =>
      within(addForm()!).getByRole<HTMLInputElement>("radio", { name });
    await userEvent.click(kind("A cash fund"));
    await userEvent.fill(fieldIn(addForm(), "Fund"), "Honeymoon");
    await userEvent.fill(fieldIn(addForm(), /^Goal/), "900");
    await userEvent.click(within(addForm()!).getByRole("button", { name: "Add fund" }));
    await userEvent.click(kind("A gift to reserve"));
    land();
    await waitFor(() => expect(kind("A cash fund").checked).toBe(true));
    expect(fieldIn(addForm(), "Fund").value).toBe("Honeymoon");
    expect(fieldIn(addForm(), /^Goal/).value).toBe("900");
  });

  it("cannot be earned twice: a second press of Save sends nothing", async () => {
    await open(WIDE, 800);
    const land = holdWrites();
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    expect(within(editForm("Kettle")!).getByRole("button", { name: "Saving…" })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    land();
    await waitFor(() => expect(names()).toContain("Blue kettle"));
    expect(writes.map((write) => write.method)).toEqual(["PATCH"]);
  });

  it("of a save does not close another gift opened since", async () => {
    await open(WIDE, 800);
    const land = holdWrites();
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(editButton("Linen"));
    await userEvent.fill(nameOf("Linen"), "Linen sheets");
    land();
    await waitFor(() => expect(names()).toContain("Blue kettle"));
    expect(nameOf("Linen").value).toBe("Linen sheets");
    expect(document.activeElement).toBe(nameOf("Linen"));
  });
});

describe("a host who may no longer edit", () => {
  const warned = () => toasts().map((t) => t.message);

  it("sees the list alone", async () => {
    setCanEdit(false);
    await open(WIDE, 800);
    expect([column(), barButton()]).toEqual([null, null]);
    expect(screen.queryAllByRole("form")).toEqual([]);
    expect(within(list()).queryByRole("button", { name: /^(Edit|Remove|Reorder)/ })).toBeNull();
  });

  it("is told when a new gift was half typed, and finds it if the right comes back", async () => {
    await open(WIDE, 800);
    await userEvent.fill(newName(), "Teapot");
    setCanEdit(false);
    await waitFor(() => expect(warned()).toHaveLength(1));
    expect([column(), addForm()]).toEqual([null, null]);
    setCanEdit(true);
    await waitFor(() => expect(newName().value).toBe("Teapot"));
    expect(warned()).toHaveLength(1);
  });

  it("is told when an open gift was changed", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    setCanEdit(false);
    await waitFor(() => expect(warned()).toHaveLength(1));
    expect(screen.queryAllByRole("form")).toEqual([]);
  });

  it("is told when only a picture's link was typed for an open gift", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    const form = editForm("Kettle")!;
    await userEvent.click(within(form).getByRole("button", { name: "Use a shop link" }));
    await userEvent.fill(fieldIn(form, "Shop link"), "https://shop.example/kettle");
    setCanEdit(false);
    await waitFor(() => expect(warned()).toHaveLength(1));
    expect(warned()[0]).toMatch(/^Your changes to “Kettle” were not saved/);
  });

  it("is told nothing when there was nothing to lose", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    setCanEdit(false);
    await waitFor(() => expect(column()).toBeNull());
    await frames(3);
    expect(warned()).toEqual([]);
  });
});

describe("removing the gift that is open", () => {
  const undo = () => screen.getByRole("button", { name: "Undo removing “Kettle”" });

  it("gives the add form back, which an undo leaves alone", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    await userEvent.click(removeButton("Kettle"));
    await waitFor(() => expect(addForm()).toBeVisible());
    await userEvent.fill(newName(), "Teapot");
    await userEvent.click(undo());
    await waitFor(() => expect(names()).toContain("Kettle"));
    expect([newName().value, editForm("Kettle")]).toEqual(["Teapot", null]);
  });

  it("gives the add form back, which a refused removal leaves alone", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => (method === "DELETE" ? json({}, 500) : undefined);
    await userEvent.click(editButton("Kettle"));
    await userEvent.click(removeButton("Kettle"));
    await waitFor(() => expect(addForm()).toBeVisible());
    await typeInto(newName(), "Teapot", 3);
    toast.dismiss(toasts().find((t) => t.message === "Removed “Kettle”")!.id);
    await waitFor(() => expect(names()).toContain("Kettle"));
    expect(document.activeElement).toBe(newName());
    expect([newName().value, newName().selectionStart]).toEqual(["Teapot", 3]);
  });
});

describe("a gift someone else takes off the list while it is open", () => {
  const said = () => toasts().map((t) => t.message);
  const without = (id: string) => FEW.filter((item) => item.id !== id);
  const LOST = "“Kettle” is no longer on the gift list, so your changes to it were not saved.";

  it("says what was lost when a save finds it gone", async () => {
    await open(WIDE, 800);
    refuse = ({ method }) => {
      if (method !== "PATCH") return undefined;
      held = without("c");
      return json({ error: "not_found" }, 404);
    };
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(addForm()).toBeVisible());
    expect(names()).toEqual(["Copper pan", "Wine fridge", "Linen"]);
    expect(said()).toEqual([LOST]);
  });

  it("says what was lost when the list is read again", async () => {
    await open(NARROW, 800);
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    setCachedRegistry("wed_1", snapshotOf(without("c")));
    await waitFor(() => expect(said()).toEqual([LOST]));
    expect(screen.queryAllByRole("form")).toEqual([]);
  });

  it("says nothing when nothing was changed", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    setCachedRegistry("wed_1", snapshotOf(without("c")));
    await waitFor(() => expect(addForm()).toBeVisible());
    expect(said()).toEqual([]);
  });

  it("says nothing of it when the host removed it, but how to undo that", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    await userEvent.fill(nameOf("Kettle"), "Blue kettle");
    await userEvent.click(removeButton("Kettle"));
    await waitFor(() => expect(addForm()).toBeVisible());
    expect(said()).toEqual(["Removed “Kettle”"]);
  });
});

const mouse = (type: "mouseMoved" | "mousePressed" | "mouseReleased", x: number, y: number) =>
  cdp().send("Input.dispatchMouseEvent", {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: type === "mouseMoved" ? 0 : 1,
  });

const grip = (title: string) =>
  screen.getByRole("button", { name: new RegExp(`^Reorder ${title}`) });

describe("gifts side by side", () => {
  const linesOf = () => new Set(rows().map((row) => Math.round(rect(row).top))).size;

  it("stand two across once each has 22rem", async () => {
    await open(1920, 900);
    const two = 2 * 22 + 0.75;
    list().style.width = `${two}rem`;
    expect(linesOf()).toBe(2);
    list().style.width = `${two - 0.1}rem`;
    expect(linesOf()).toBe(4);
  });

  it("land where they are dropped, the others making room as they pass", async () => {
    await open(1920, 900);
    list().style.width = "50rem";
    const frame = window.frameElement!.getBoundingClientRect();
    const handle = rect(grip("Copper pan"));
    const from = {
      x: frame.left + handle.left + handle.width / 2,
      y: frame.top + handle.top + handle.height / 2,
    };
    const step = rect(rows()[1]!).left - rect(rows()[0]!).left;
    expect(step).toBeGreaterThan(300);
    const beside = rect(rowOf("Wine fridge")).left;
    await mouse("mouseMoved", from.x, from.y);
    await mouse("mousePressed", from.x, from.y);
    await mouse("mouseMoved", from.x + step / 2, from.y + 4);
    await mouse("mouseMoved", from.x + step, from.y + 4);
    await waitFor(() => expect(rect(rowOf("Wine fridge")).left).toBeCloseTo(beside - step, 0));
    await mouse("mouseReleased", from.x + step, from.y + 4);
    await waitFor(() => expect(names()).toEqual(["Wine fridge", "Copper pan", "Kettle", "Linen"]));
    expect(writes.at(-1)!.body).toEqual({ orderedIds: ["b", "a", "c", "d"] });
    await waitFor(() => {
      const [first, second] = [rect(rowOf("Wine fridge")).left, rect(rowOf("Copper pan")).left];
      expect(Math.round(second - first)).toBe(Math.round(step));
    });
  });

  it("stay where they are for a short pull on the handle", async () => {
    await open(1920, 900);
    list().style.width = "50rem";
    const frame = window.frameElement!.getBoundingClientRect();
    const handle = rect(grip("Wine fridge"));
    const [x, y] = [frame.left + handle.left + 8, frame.top + handle.top + handle.height / 2];
    const place = rect(rowOf("Copper pan")).left;
    await mouse("mouseMoved", x, y);
    await mouse("mousePressed", x, y);
    await mouse("mouseMoved", x - 60, y);
    await frames(20);
    expect(rect(rowOf("Copper pan")).left).toBe(place);
    await mouse("mouseReleased", x - 60, y);
    await frames(3);
    expect(names()).toEqual(["Copper pan", "Wine fridge", "Kettle", "Linen"]);
    expect(writes).toEqual([]);
  });

  it("move one place at a time by the arrow keys, sideways too", async () => {
    await open(1920, 900);
    list().style.width = "50rem";
    grip("Copper pan").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(names()).toEqual(["Wine fridge", "Copper pan", "Kettle", "Linen"]);
    expect(document.activeElement).toBe(grip("Copper pan"));
    await userEvent.keyboard("{ArrowLeft}");
    expect(names()).toEqual(["Copper pan", "Wine fridge", "Kettle", "Linen"]);
  });

  it.each([
    [390, 844],
    [951, 585],
    [WIDE, 800],
    [1920, 900],
  ])("hold a name that cannot be broken, and their buttons at its end, at %ix%i", async (...at) => {
    const long = "Kettle".repeat(12);
    await open(...at, [
      gift("a", long, 0, {
        category: "Kitchenware".repeat(8),
        priceMinor: 4500,
        description: "Enamel".repeat(12),
      }),
      gift("b", "Wine fridge", 1),
    ]);
    for (const title of [long, "Wine fridge"]) {
      const row = rowOf(title);
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      const [name] = within(row).getAllByText(title);
      const claimed = within(row).getByText("0 of 1 claimed");
      const under = rect(claimed).top >= rect(name!).bottom - 1;
      expect(under || rect(claimed).left >= rect(name!).right).toBe(true);
      expect(rect(editButton(title)).left).toBeGreaterThanOrEqual(rect(name!).right);
      expect(rect(editButton(title)).left).toBeGreaterThanOrEqual(rect(claimed).right);
    }
  });

  it.each([
    [320, 640],
    [390, 844],
    [951, 585],
    [WIDE, 800],
  ])("keep their words off a move button the keyboard shows, at %ix%i", async (...at) => {
    const title = "Copper pan with a long handle";
    await open(...at, [gift("a", title, 0, { priceMinor: 24_900 }), gift("b", "Wine fridge", 1)]);
    const row = rowOf(title);
    const move = within(row).getByRole("button", { name: `Move ${title} down` });
    move.focus();
    await frames(3);
    expect(rect(move).width).toBeGreaterThan(100);
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    const parts = [
      move,
      within(row)
        .getAllByText(title)
        .find((el) => !el.closest("button"))!,
      editButton(title),
      within(row).getByRole("button", { name: `Remove ${title}` }),
    ].map(rect);
    expect(parts[1]!.width).toBeGreaterThan(100);
    for (const [i, a] of parts.entries()) {
      expect(a.right).toBeLessThanOrEqual(rect(row).right);
      for (const b of parts.slice(i + 1)) {
        const isApart =
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        expect(isApart).toBe(true);
      }
    }
  });

  it.each([320, 390, 951, WIDE])(
    "wrap a move button too long for its row, at %ipx",
    async (width) => {
      const title = `${"A copper pan with a long handle and a lid ".repeat(3)}to match`;
      await open(width, 800, [gift("a", title, 0), gift("b", "Wine fridge", 1)]);
      const row = rowOf(title);
      const move = within(row).getByRole("button", { name: `Move ${title} down` });
      move.focus();
      await frames(3);
      const inside = row.clientLeft + Number.parseFloat(getComputedStyle(row).paddingRight);
      expect(rect(move).right).toBeLessThanOrEqual(rect(row).right - inside + 0.5);
      const handle = within(row).getByRole("button", { name: /^Reorder / });
      expect(rect(handle).width).toBeGreaterThanOrEqual(24);
      expect(move.scrollHeight).toBeLessThanOrEqual(move.clientHeight);
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    },
  );

  it("are never wider than the narrowest phone", async () => {
    await open(320, 640, [
      gift("a", "A very long name for a gift that goes on for two lines", 0, {
        category: "Kitchen",
        priceMinor: 1_250_000,
        externalUrl: "https://shop.example/pan",
      }),
    ]);
    expect(rect(rows()[0]!).right).toBeLessThanOrEqual(rect(list()).right + 0.5);
    expect(root.scrollWidth).toBeLessThanOrEqual(320);
  });
});

describe("on paper", () => {
  it("prints no form for a gift that is open beside the list", async () => {
    await open(WIDE, 800);
    await userEvent.click(editButton("Kettle"));
    await commands.emulateMedia({ media: "print" });
    await frames(3);
    expect(screen.queryAllByRole("form")).toEqual([]);
  });

  it("prints no form for a gift that is open under its row", async () => {
    await open(NARROW, 800);
    await userEvent.click(editButton("Kettle"));
    await commands.emulateMedia({ media: "print" });
    await frames(3);
    expect(screen.queryAllByRole("form")).toEqual([]);
  });

  it.each([WIDE, NARROW])("prints the gifts and no form, from %ipx", async (width) => {
    await open(width, 800);
    if (width === NARROW) await userEvent.click(barButton()!);
    await commands.emulateMedia({ media: "print" });
    await frames(3);
    expect(screen.queryAllByRole("form")).toEqual([]);
    expect(rect(list()).width).toBeCloseTo(rect(list().closest(".bench")!).width, 0);
  });
});

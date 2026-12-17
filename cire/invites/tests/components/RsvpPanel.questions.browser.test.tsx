import { PALETTE_PRESET_KEYS, type PalettePresetKey } from "@cire/theme";
import { cleanup, fireEvent, render, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import { EventSheet } from "../../src/components/EventSheet";
import { applyPaletteToRoot } from "../../src/components/invite-theme";
import type { RsvpQuestion } from "../../src/components/rsvp-answers";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";
import { description } from "../test-support/described";
import { wordsRatio } from "../test-support/paint";

const EVENT = "evt-1";
const SHOTS = "__screenshots__/RsvpPanel.questions.browser.test.tsx";

const event: EventSummary = {
  id: EVENT,
  name: "Dinner",
  description: "",
  startAt: "2027-09-18T16:00:00+10:00",
  endAt: "2027-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const member = (guestId: string, firstName: string, plusOneOf: string | null): FamilyMember => ({
  guestId,
  firstName,
  lastName: "Okafor",
  nickname: null,
  eventIds: [EVENT],
  plusOneOf,
});
const members = [member("ada", "Ada", null), member("pat", "Pat", "ada")];
const three = [...members, member("bo", "Bo", null)];

const UNBROKEN = "Slowroasted";
const unbroken = (length: number) => UNBROKEN.repeat(20).slice(0, length);
const TABLE = "Which table suits you?";
const WHERE = "Where would you like to sit?";
const SEAT = "Near the band";
const RETIRED = "Duck leg confit with plums";

const question = (id: string, over: Partial<RsvpQuestion>): RsvpQuestion => ({
  id,
  kind: "text",
  scope: "person",
  prompt: "Which song gets you dancing?",
  rev: 1,
  options: [],
  ...over,
});
const questions: RsvpQuestion[] = [
  question("meal", {
    kind: "meal",
    prompt: unbroken(200),
    options: Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, label: `${i}${unbroken(79)}` })),
  }),
  question("table", {
    kind: "single_choice",
    prompt: TABLE,
    options: [
      { id: "near", label: "Near the band" },
      { id: "far", label: "Somewhere quiet" },
    ],
  }),
  question("song", {}),
  question("wine", { kind: "yes_no", prompt: "Will you have wine with dinner?" }),
  question("bus", { kind: "yes_no", scope: "household", prompt: "Will you take the bus home?" }),
  question("hotel", { scope: "household", prompt: unbroken(200) }),
];

const answer = (questionId: string, guestId: string | null, over: object) => ({
  questionId,
  eventId: EVENT,
  guestId,
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
  ...over,
});
const answers = [
  answer("meal", "ada", { optionId: "m2" }),
  answer("song", "ada", { textValue: unbroken(220) }),
  answer("seat", "ada", {
    textValue: unbroken(220),
    asked: false,
    prompt: unbroken(200),
  }),
  answer("meal", "pat", { optionId: "duck", optionRetired: true, retiredLabel: unbroken(80) }),
  answer("table", "pat", { optionId: "bar", optionRetired: true, retiredLabel: RETIRED }),
  answer("seat", "pat", { textValue: SEAT, asked: false, prompt: WHERE }),
  answer("bus", null, { boolValue: true }),
];
const reply = (guestId: string, over: Partial<RsvpSummary> = {}): RsvpSummary => ({
  guestId,
  eventId: EVENT,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: true,
  ...over,
});

const TALL_PHONE: [number, number] = [320, 5000];
const PHONE: [number, number] = [390, 844];

interface Sheet {
  preset?: PalettePresetKey;
  closed?: boolean;
  members?: FamilyMember[];
  existingRsvps?: RsvpSummary[];
  questions?: RsvpQuestion[];
  answers?: object[];
}

async function open(size: [number, number], sheet: Sheet = {}) {
  applyPaletteToRoot({
    headingFont: null,
    bodyFont: null,
    palettePreset: sheet.preset ?? "evergreen",
  });
  await page.viewport(...size);
  render(() => (
    <EventSheet
      panel="rsvp"
      siteUrl="https://invite.test/w"
      event={event}
      members={sheet.members ?? members}
      existingRsvps={sheet.existingRsvps ?? [reply("ada"), reply("pat")]}
      questions={sheet.questions ?? questions}
      answers={sheet.answers ?? answers}
      closed={sheet.closed}
      apiUrl="https://api.test"
      onClose={() => {}}
    />
  ));
  await settled();
}

async function settled() {
  await new Promise(requestAnimationFrame);
  const running = document.querySelector("dialog")!.getAnimations({ subtree: true });
  await Promise.allSettled(running.map((a) => a.finished));
}

function card(name: string): HTMLElement {
  const legends = [...document.querySelectorAll("dialog legend")];
  return legends.find((l) => l.textContent?.includes(name))!.closest("fieldset") as HTMLElement;
}

const sheetScroller = () => document.querySelector("dialog")!.lastElementChild as HTMLElement;
const button = (name: string) =>
  within(document.querySelector("dialog")!).getByRole("button", { name });
const refusal = () => document.querySelector<HTMLElement>("dialog [role='alert']")!;

function asked(name: string, prompt: string): HTMLElement {
  return within(card(name)).getAllByText(prompt).at(-1)!.parentElement as HTMLElement;
}

const clearing = (block: HTMLElement) => within(block).getByRole("button", { name: /^Clear/ });

async function refuse() {
  fireEvent.click(button("Save"));
  await waitFor(() => expect(refusal()).toBeTruthy());
  await settled();
}

function spills(): string[] {
  const scroller = sheetScroller();
  const words = [
    ...scroller.querySelectorAll("p, label, legend, dt, dd, label > span, [role='alert'] > div"),
  ].filter((el) => !el.closest("[aria-label^='Dietary requirements']"));
  return [scroller, ...words]
    .filter((el) => el.clientWidth > 1 && el.scrollWidth > el.clientWidth)
    .map((el) => `${el.tagName}: ${el.textContent.slice(0, 24)}`);
}

function fingerRoom(el: HTMLElement): number {
  el.scrollIntoView({ block: "center" });
  const box = el.getBoundingClientRect();
  const heights = [box.left + 1, box.left + box.width / 2, box.right - 1].map((x) => {
    let hit = 0;
    for (let y = box.top - 30; y < box.bottom + 30; y += 0.5) {
      if (el.contains(document.elementFromPoint(x, y))) hit += 0.5;
    }
    return hit;
  });
  return Math.min(...heights);
}

describe("the couple's questions, as laid out", () => {
  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    applyPaletteToRoot(null);
    await page.viewport(414, 896);
  });

  it("keep their longest words inside the card at 320px, open, declined and closed", async () => {
    await open(TALL_PHONE);
    expect(spills()).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/open-320.png` });

    for (const name of ["Ada", "Pat"]) {
      fireEvent.click(within(card(name)).getByRole("button", { name: "Not attending" }));
    }
    await settled();
    expect(within(card("For your household")).getByText(/Saving this reply removes/)).toBeTruthy();
    expect(spills()).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/declined-320.png` });
    cleanup();

    await open(TALL_PHONE, { closed: true });
    expect(within(card("Ada")).getAllByRole("definition")).toHaveLength(3);
    expect(spills()).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/closed-320.png` });
  });

  it("move nothing when an answer is given, cleared or chosen again", async () => {
    await open(PHONE);
    const places = () =>
      [...document.querySelectorAll("dialog fieldset input, dialog legend")].map(
        (el) => Math.round((el.getBoundingClientRect().top + sheetScroller().scrollTop) * 10) / 10,
      );
    const before = places();
    const radio = (block: HTMLElement, name: string) => within(block).getByRole("radio", { name });

    const retired = asked("Pat", TABLE);
    const line = within(retired).getByText(new RegExp(`^${RETIRED} is no longer on offer`));
    const group = within(retired).getByRole("radiogroup");
    expect(description(group)).toContain("no longer on offer");
    for (const press of [
      () => fireEvent.click(radio(retired, "Near the band")),
      () => fireEvent.click(clearing(retired)),
      () => fireEvent.click(radio(retired, "Somewhere quiet")),
    ]) {
      press();
      await settled();
      expect(getComputedStyle(line).visibility).toBe("hidden");
      expect(description(group)).not.toContain("no longer on offer");
      expect(places()).toEqual(before);
    }

    const empty = asked("Ada", TABLE);
    fireEvent.click(radio(empty, "Near the band"));
    await settled();
    expect(places()).toEqual(before);
    fireEvent.click(clearing(empty));
    await settled();
    expect(places()).toEqual(before);

    const fixed = asked("Ada", unbroken(200));
    fireEvent.click(clearing(fixed));
    await settled();
    expect(within(fixed).getByText("Cleared")).toBeTruthy();
    expect(places()).toEqual(before);
    fireEvent.click(within(fixed).getByRole("button", { name: /^Undo/ }));
    await settled();
    expect(places()).toEqual(before);
  });

  it.each([320, 390])(
    "give a finger 44px on every radio, Clear and Undo at %ipx",
    async (width) => {
      await open([width, 844], {
        members: three,
        existingRsvps: [reply("ada"), reply("pat"), reply("bo")],
      });
      const rows = () => [
        ...document.querySelectorAll<HTMLElement>("dialog [role='radiogroup'] label"),
        ...within(document.querySelector("dialog")!).getAllByRole("button", {
          name: /^(Clear|Undo)/,
        }),
      ];
      const short = () =>
        rows()
          .map((el) => ({ what: el.textContent.slice(0, 40), height: fingerRoom(el) }))
          .filter(({ height }) => height < 44);
      expect(rows().length).toBeGreaterThan(20);
      expect(short()).toEqual([]);
      for (const fixed of [asked("Ada", unbroken(200)), asked("Pat", WHERE)]) {
        fireEvent.click(clearing(fixed));
        await settled();
        expect(within(fixed).getByRole("button", { name: /^Undo/ })).toBeTruthy();
      }
      expect(short()).toEqual([]);
    },
  );

  it("keep the keyboard on the question after Clear and Undo, with the whole ring in view", async () => {
    await open(PHONE);
    const prompt = unbroken(200);
    const ada = within(card("Ada"));
    const fixed = ada.getAllByText(prompt).at(-1)!.parentElement as HTMLElement;
    within(fixed)
      .getByRole("button", { name: /^Clear/ })
      .focus();
    await userEvent.keyboard("{Enter}");
    const undo = within(fixed).getByRole("button", { name: /^Undo/ });
    expect(document.activeElement).toBe(undo);
    expect(undo.matches(":focus-visible")).toBe(true);
    await settled();

    const { outlineWidth, outlineOffset } = getComputedStyle(undo);
    const ring = Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset);
    expect(ring).toBeGreaterThan(0);
    const clip = undo.closest(".overflow-clip")!.getBoundingClientRect();
    const box = undo.getBoundingClientRect();
    expect(box.bottom + ring).toBeLessThanOrEqual(clip.bottom);
    expect(box.right + ring).toBeLessThanOrEqual(clip.right);

    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(within(fixed).getByRole("button", { name: /^Clear/ }));

    const meal = ada.getAllByRole("radiogroup")[0]!;
    within(meal.parentElement!.parentElement!)
      .getByRole("button", { name: /^Clear/ })
      .focus();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(within(meal).getAllByRole("radio")[0]);
    await userEvent.keyboard("{ArrowDown}");
    expect((within(meal).getAllByRole("radio")[1] as HTMLInputElement).checked).toBe(true);
  });

  const withoutRecords = ["ada", "pat", "bo"].map((id) => reply(id, { consentCurrent: false }));

  function expectSaveInReach() {
    const port = sheetScroller().getBoundingClientRect();
    for (const name of ["Cancel", "Save"]) {
      const box = button(name).getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(port.top);
      expect(box.bottom).toBeLessThanOrEqual(Math.min(port.bottom, window.innerHeight));
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expect(button(name).contains(hit)).toBe(true);
    }
  }

  it("say why a save was refused where the guest is, at the top of a three-guest form", async () => {
    await open(PHONE, { members: three, existingRsvps: withoutRecords });
    const scroller = sheetScroller();
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight * 3);
    expect(scroller.scrollTop).toBe(0);
    button("Save").focus();
    await refuse();

    expect(scroller.scrollTop).toBe(0);
    expect(document.activeElement).toBe(button("Save"));
    const box = refusal().getBoundingClientRect();
    expect(box.top).toBeGreaterThan(scroller.getBoundingClientRect().top);
    expect(box.bottom).toBeLessThanOrEqual(button("Save").getBoundingClientRect().top);
    for (const y of [box.top + 2, box.bottom - 2]) {
      const hit = document.elementFromPoint(box.left + box.width / 2, y);
      expect(refusal().contains(hit)).toBe(true);
    }
    const tick = within(document.querySelector("dialog")!).getByRole("checkbox", {
      name: /^I agree/,
    });
    expect(description(tick)).toBe(refusal().textContent);
    expectSaveInReach();
    await page.screenshot({ path: `${SHOTS}/refused-390.png` });
  });

  it.each([false, true])(
    "leave no control focused behind the bar, refused: %s",
    async (refused) => {
      await open(PHONE, { members: three, existingRsvps: withoutRecords });
      if (refused) await refuse();
      const scroller = sheetScroller();
      const bar = button("Save").parentElement!;
      scroller.focus();
      const seen = new Set<Element>();
      const behind: string[] = [];
      for (;;) {
        await userEvent.keyboard("{Tab}");
        const el = document.activeElement!;
        if (bar.contains(el) || seen.has(el)) break;
        seen.add(el);
        if (el.getBoundingClientRect().bottom > bar.getBoundingClientRect().top) {
          behind.push(`${el.tagName}: ${(el.closest("label") ?? el).textContent.slice(0, 24)}`);
        }
      }
      expect(seen.size).toBeGreaterThan(40);
      expect(behind).toEqual([]);
    },
  );

  it("break a guest's name of one long word, in the legend, the tick and the refusal", async () => {
    const name = "Wolfeschlegelsteinhausenbergerdorffwelchevoralternwarengewissenhaft";
    await open(TALL_PHONE, {
      members: [member("ada", name, null), member("pat", name, "ada")],
      existingRsvps: ["ada", "pat"].map((id) =>
        reply(id, { consentCurrent: false, submittedBy: { guestId: "ada", firstName: name } }),
      ),
    });
    await refuse();
    expect(refusal().textContent).toContain(name);
    expect(spills()).toEqual([]);
  });

  it("set right-to-left words from the right, inside the form's own sentences too", async () => {
    const prompt = "\u05de\u05d4 \u05dc\u05d0\u05db\u05d5\u05dc?";
    const label = "\u05db\u05d1\u05e9!";
    await open(PHONE, {
      questions: [
        question("meal", { kind: "meal", prompt, options: [{ id: "lamb", label }] }),
        question("song", { prompt }),
      ],
      answers: [
        answer("meal", "ada", { optionId: "duck", optionRetired: true, retiredLabel: label }),
        answer("seat", "ada", { textValue: label, asked: false, prompt }),
      ],
    });
    const ada = within(card("Ada"));
    const leftmost = (el: Element, mark: string) => {
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        const at = node.textContent!.indexOf(mark);
        if (at < 1) continue;
        const left = (i: number) => {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          return range.getBoundingClientRect().left;
        };
        return left(at) < left(at - 1);
      }
      return null;
    };
    const [meal, song, seat] = ada.getAllByText(prompt) as [HTMLElement, HTMLElement, HTMLElement];
    expect([meal, song, seat].map((el) => leftmost(el, "?"))).toEqual([true, true, true]);
    expect(ada.getAllByText(label).map((el) => leftmost(el, "!"))).toEqual([true, true]);
    expect(leftmost(ada.getByText(/is no longer on offer/), "!")).toBe(true);

    const field = ada.getByRole("textbox", { name: prompt });
    await userEvent.fill(field, "\u05e9\u05d9\u05e8\u202e");
    await refuse();
    expect(getComputedStyle(field).direction).toBe("rtl");
    expect(leftmost(refusal(), "?")).toBe(true);
    await page.screenshot({ path: `${SHOTS}/right-to-left-390.png` });
  });

  it.each([
    ["a 320px phone", [320, 568]],
    ["a page zoomed to 400%", [320, 256]],
  ] as const)("keep Save in reach under the longest refusal, on %s", async (_, size) => {
    await open([...size], { members: three });
    fireEvent.input(asked("For your household", unbroken(200)).querySelector("input")!, {
      target: { value: "Hi\u202eyou" },
    });
    await refuse();
    expect(refusal().textContent).toContain(unbroken(200));
    expect(spills()).toEqual([]);
    expectSaveInReach();
    await page.screenshot({ path: `${SHOTS}/refused-long-${size[0]}x${size[1]}.png` });

    const now = { rsvps: ["ada", "pat", "bo"].map((id) => reply(id)), answers: [] };
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json(now)));
    fireEvent.input(asked("For your household", unbroken(200)).querySelector("input")!, {
      target: { value: "The Harbour Hotel" },
    });
    fireEvent.click(
      within(document.querySelector("dialog")!).getByRole("checkbox", { name: /^I agree/ }),
    );
    fireEvent.click(button("Save"));
    await waitFor(() => expect(refusal()?.textContent).toContain("this answer was removed"));
    await settled();
    expect(spills()).toEqual([]);
    expectSaveInReach();

    const box = refusal().parentElement as HTMLElement;
    expect(box.clientHeight).toBeGreaterThan(15);
    expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
    box.focus();
    expect(document.activeElement).toBe(box);
    box.scrollTop = box.scrollHeight;
    const end = refusal().getBoundingClientRect().bottom;
    expect(Math.round(end)).toBeLessThanOrEqual(Math.round(box.getBoundingClientRect().bottom));
    await page.screenshot({ path: `${SHOTS}/moved-long-${size[0]}x${size[1]}.png` });
  });

  it.each(PALETTE_PRESET_KEYS)("read at 4.5:1 or better on the %s preset", async (preset) => {
    await open(PHONE, { preset, members: three, existingRsvps: withoutRecords });
    const ada = within(card("Ada"));
    const chosen = ada
      .getAllByRole("radio")
      .find((r) => (r as HTMLInputElement).checked)!
      .closest("label")!;
    fireEvent.click(clearing(asked("Ada", unbroken(200))));
    await refuse();
    const words: Record<string, HTMLElement> = {
      prompt: ada.getByText(TABLE),
      optional: ada.getAllByText("Optional")[0]!,
      clear: ada.getAllByRole("button", { name: /^Clear/ })[0]!,
      cleared: ada.getByText("Cleared"),
      chosen,
      retired: within(card("Pat")).getByText(new RegExp(`^${RETIRED} is no longer on offer`)),
      refusal: refusal(),
    };
    const ratios = (of: Record<string, HTMLElement>) => {
      for (const [name, el] of Object.entries(of)) {
        const ratio = wordsRatio(el);
        expect({ name, ratio, ok: ratio >= 4.5 }).toMatchObject({ name, ok: true });
      }
    };
    ratios(words);
    await page.screenshot({ path: `${SHOTS}/open-390-${preset}.png` });

    fireEvent.click(within(card("Pat")).getByRole("button", { name: "Not attending" }));
    await settled();
    ratios({ removal: within(card("Pat")).getByText(/^Saving this reply removes/) });
  });
});

import { cleanup, fireEvent, render, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import { EventSheet } from "../../src/components/EventSheet";
import { applyPaletteToRoot } from "../../src/components/invite-theme";
import type { RsvpQuestion } from "../../src/components/rsvp-answers";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";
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

const UNBROKEN = "Slowroasted";
const unbroken = (length: number) => UNBROKEN.repeat(20).slice(0, length);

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
    prompt: "Which table suits you?",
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
  answer("bus", null, { boolValue: true }),
];
const reply = (guestId: string): RsvpSummary => ({
  guestId,
  eventId: EVENT,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: true,
});

const TALL_PHONE: [number, number] = [320, 5000];
const SCHEMES = { dark: "evergreen", light: "chapel" } as const;

async function open(scheme: keyof typeof SCHEMES, size: [number, number], closed = false) {
  applyPaletteToRoot({ headingFont: null, bodyFont: null, palettePreset: SCHEMES[scheme] });
  await page.viewport(...size);
  render(() => (
    <EventSheet
      panel="rsvp"
      siteUrl="https://invite.test/w"
      event={event}
      members={members}
      existingRsvps={[reply("ada"), reply("pat")]}
      questions={questions}
      answers={answers}
      closed={closed}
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

function spills(): string[] {
  const scroller = document.querySelector("dialog")!.lastElementChild as HTMLElement;
  const words = [...scroller.querySelectorAll("p, label, dt, dd, label > span")].filter(
    (el) => !el.closest("[aria-label^='Dietary requirements']"),
  );
  return [scroller, ...words]
    .filter((el) => el.scrollWidth > el.clientWidth)
    .map((el) => `${el.tagName}: ${el.textContent.slice(0, 24)}`);
}

describe("the couple's questions, as laid out", () => {
  afterEach(async () => {
    cleanup();
    applyPaletteToRoot(null);
    await page.viewport(414, 896);
  });

  it("keep their longest words inside the card at 320px, open, declined and closed", async () => {
    await open("dark", TALL_PHONE);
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

    await open("dark", TALL_PHONE, true);
    expect(within(card("Ada")).getAllByRole("definition")).toHaveLength(3);
    expect(spills()).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/closed-320.png` });
  });

  it("keep the keyboard on the question after Clear and Undo, with the whole ring in view", async () => {
    await open("dark", [390, 844]);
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

  it.each(["dark", "light"] as const)("read at 4.5:1 or better on a %s scheme", async (scheme) => {
    await open(scheme, [390, 844]);
    const ada = within(card("Ada"));
    const chosen = ada
      .getAllByRole("radio")
      .find((r) => (r as HTMLInputElement).checked)!
      .closest("label")!;
    const words = {
      prompt: ada.getByText("Which table suits you?"),
      optional: ada.getAllByText("Optional")[0]!,
      clear: ada.getAllByRole("button", { name: /^Clear/ })[0]!,
      chosen,
      retired: within(card("Pat")).getByText(/no longer on offer/),
    };
    for (const [name, el] of Object.entries(words)) {
      const ratio = wordsRatio(el);
      expect({ name, ratio, ok: ratio >= 4.5 }).toMatchObject({ name, ok: true });
    }
    await page.screenshot({ path: `${SHOTS}/open-390-${scheme}.png` });
  });
});

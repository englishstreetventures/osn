import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => "t", error: () => "t", info: () => "t", remove: () => {} },
  toasts: () => [],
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
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import type { AskedQuestion, HeldAnswer, ReplyRead } from "../../src/lib/record-reply";
import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import { SIZES } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";

const LONG = "Barramundi".repeat(20);
const FIRST = `Ada${"lovelace".repeat(6)}`;
const NAME = `${FIRST} Sharma`;

const choice = (i: number): AskedQuestion => ({
  id: `q${i}`,
  kind: i === 0 ? "meal" : "single_choice",
  scope: i === 5 ? "household" : "person",
  prompt: `Q${i} ${LONG}`.slice(0, 200),
  rev: 1,
  options: Array.from({ length: 8 }, (_, at) => ({
    id: `q${i}o${at}`,
    label: `${at} ${LONG}`.slice(0, 80),
  })),
});
const SIX = Array.from({ length: 6 }, (_, i) => choice(i));
const SONG: AskedQuestion = {
  id: "song",
  kind: "text",
  scope: "person",
  prompt: "A song?",
  rev: 1,
  options: [],
};
const MEAL: AskedQuestion = {
  ...choice(0),
  id: "meal",
  prompt: "Dinner?",
  options: [
    { id: "lamb", label: "Lamb" },
    { id: "fish", label: "Barramundi" },
  ],
};
const held = (questionId: string, value: Partial<HeldAnswer>): HeldAnswer => ({
  questionId,
  guestId: "g1",
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
  ...value,
});

const REPLY = {
  status: "attending" as const,
  dietary: "No nuts",
  dietaryPresets: [] as string[],
  consentSource: "guest" as const,
};
const LIST = {
  events: [
    {
      id: "evt_1",
      name: "Reception",
      invited: 1,
      attending: 1,
      declined: 0,
      maybe: 0,
      responded: 1,
      noResponse: 0,
      guests: [
        {
          guestId: "g1",
          firstName: FIRST,
          lastName: "Sharma",
          familyName: "Sharma",
          familyCode: "SHARMA-WIDGET-AB3K9",
          ...REPLY,
        },
      ],
      unresponded: [],
    },
  ],
};
const read = (questions: readonly AskedQuestion[], answers: readonly HeldAnswer[]): ReplyRead => ({
  name: NAME,
  plusOne: false,
  reply: REPLY,
  canAsk: true,
  questions: [...questions],
  answers: [...answers],
  hidden: [],
  removedBy: { declined: ["dietary", "meal"], maybe: [] },
  basis: "basis-1",
});

async function open(width: number, height: number, reply: ReplyRead) {
  await page.viewport(width, height);
  routeFetch(authFetch, { rsvps: LIST, reply });
  renderOrganiserPage({ module: "guests", sub: "rsvps", pageEvent: "evt_1" });
  (await screen.findByRole("button", { name: `Edit reply for ${NAME}` })).click();
  const form = (await screen.findByLabelText("Status")).closest("form")!;
  await within(form).findAllByRole("radiogroup");
  await document.fonts.ready;
  return form;
}

const saveButton = () => screen.getByRole("button", { name: "Save reply" });
const hits = (el: Element, dy: number) => {
  el.scrollIntoView({ block: "center" });
  const box = el.getBoundingClientRect();
  const found = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + dy);
  return found !== null && el.contains(found);
};

describe("the record-a-reply form, laid out", () => {
  afterEach(() => {
    cleanup();
    __resetRsvpsCache();
    authFetch.mockReset();
  });

  it.each(SIZES)("keeps six long questions on the page at %ipx", async (width, height) => {
    const editor = await open(width, height, read(SIX, [held("q1", { optionId: "q1o7" })]));
    expect(within(editor).getAllByRole("radiogroup")).toHaveLength(6);
    const edge = editor.getBoundingClientRect().right;
    const words = within(editor).getAllByText(/Barramundi|lovelace/);
    expect(words.length).toBeGreaterThan(SIX.length * 8);
    expect(words.every((el) => el.getBoundingClientRect().right <= edge)).toBe(true);
    expect(editor.scrollWidth).toBeLessThanOrEqual(editor.clientWidth);
  });

  it.each([
    [1280, 800],
    [390, 844],
  ])("holds a question's room while the questions load, at %ipx", async (width, height) => {
    await page.viewport(width, height);
    const plain: AskedQuestion = {
      ...MEAL,
      prompt: "What would you like for dinner?",
      options: ["Lamb", "Barramundi", "Risotto"].map((label) => ({ id: label, label })),
    };
    routeFetch(authFetch, { rsvps: LIST, reply: read([plain], []) });
    const routed = authFetch.getMockImplementation()!;
    let land = () => {};
    const landed = new Promise<void>((resolve) => (land = resolve));
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/guests/g1/rsvps/")) await landed;
      return routed(url, init);
    });
    renderOrganiserPage({ module: "guests", sub: "rsvps", pageEvent: "evt_1" });
    (await screen.findByRole("button", { name: `Edit reply for ${NAME}` })).click();
    const form = (await screen.findByLabelText("Status")).closest("form")!;
    await document.fonts.ready;

    const says = within(form).getByText("Loading questions…");
    expect(says.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(form.querySelector("[aria-busy=true] [inert]")).not.toBeNull();
    expect(within(form).queryByRole("radiogroup")).toBeNull();
    const waiting = form.getBoundingClientRect().height;

    land();
    await within(form).findByRole("radiogroup");
    expect(within(form).queryByText("Loading questions…")).toBeNull();
    expect(Math.abs(form.getBoundingClientRect().height - waiting)).toBeLessThanOrEqual(2);
  });

  it("gives every choice, Clear and the box 44px on a phone", async () => {
    const form = await open(390, 844, read([MEAL, SONG], [held("meal", { optionId: "lamb" })]));
    (await screen.findByRole("radio", { name: "Barramundi" })).click();
    const box = await screen.findByRole("checkbox", { name: /^I confirm the guest/ });
    const targets = [
      ...within(form)
        .getAllByRole("radio")
        .map((el) => el.closest("label")!),
      ...screen.getAllByRole("button", { name: /^Clear/ }),
      box.closest("label")!,
    ];
    const short = targets.filter((el) => [-21, 21].some((dy) => !hits(el, dy)));
    expect(short.map((el) => el.textContent)).toEqual([]);
  });

  it("keeps every target clear of the next on a phone, though Clear wraps under its prompt", async () => {
    const DINNER = { ...MEAL, prompt: "What would you like to have for dinner?" };
    const BUS: AskedQuestion = { ...SONG, id: "bus", kind: "yes_no", prompt: "A seat on the bus?" };
    const TUNE = { ...SONG, prompt: "Which song will get you up and dancing?" };
    const form = await open(
      390,
      844,
      read(
        [DINNER, BUS, TUNE, { ...MEAL, id: "late", prompt: "Supper?" }],
        [held("meal", { optionId: "lamb" }), held("song", { textValue: "Waterloo" })],
      ),
    );
    (await screen.findByRole("radio", { name: "Yes" })).click();
    const box = await screen.findByRole("checkbox", { name: /^I confirm the guest/ });
    const clears = screen.getAllByRole("button", { name: /^Clear/ });
    const prompt = screen.getByText(DINNER.prompt).getBoundingClientRect();
    expect(clears[0]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(prompt.bottom);
    const targets = [
      ...clears.map((el) => {
        const { left, right, top, height } = el.getBoundingClientRect();
        const reach = Number.parseFloat(getComputedStyle(el, "::after").height) / 2;
        const middle = top + height / 2;
        return { name: el.ariaLabel, left, right, top: middle - reach, bottom: middle + reach };
      }),
      ...[...within(form).getAllByRole("radio"), box].map((el) => {
        const { left, right, top, bottom } = el.closest("label")!.getBoundingClientRect();
        return { name: el.closest("label")!.textContent, left, right, top, bottom };
      }),
      ...within(form)
        .getAllByRole("textbox")
        .map((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return { name: el.id, left, right, top, bottom };
        }),
    ];
    const met = targets.flatMap((a, i) =>
      targets
        .slice(i + 1)
        .filter(
          (b) =>
            a.left < b.right - 0.5 &&
            b.left < a.right - 0.5 &&
            a.top < b.bottom - 0.5 &&
            b.top < a.bottom - 0.5,
        )
        .map((b) => `${a.name} ${a.top}–${a.bottom} meets ${b.name} ${b.top}–${b.bottom}`),
    );
    expect(met).toEqual([]);
  });

  it("keeps the keyboard in the form after Clear, and after the confirmation", async () => {
    await open(1280, 800, read([MEAL], [held("meal", { optionId: "lamb" })]));
    (await screen.findByRole("button", { name: /^Clear/ })).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getAllByRole("radio", { name: /Lamb|Barramundi/ })).toContain(
      document.activeElement,
    );
    await userEvent.selectOptions(screen.getByLabelText("Status"), "declined");
    saveButton().focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(saveButton()).toHaveFocus());
  });
});

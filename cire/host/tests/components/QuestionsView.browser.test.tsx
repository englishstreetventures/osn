import { cleanup, screen, waitFor } from "@tools/solid-testing";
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
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import { __resetEventsCache } from "../../src/lib/events-store";
import type { QuestionOption, RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { SIZES } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";

const PROMPT =
  `Which of the two sittings would you like, and is there ${"anything".repeat(19)}`.slice(0, 200);
const LABEL = "Barramundi".repeat(8);

const option = (id: string, over: Partial<QuestionOption> = {}): QuestionOption => ({
  id,
  label: `${id} ${LABEL}`.slice(0, 80),
  sortOrder: 0,
  retired: false,
  chosen: false,
  shownCount: 0,
  ...over,
});
const question = (id: string, over: Partial<RsvpQuestion> = {}): RsvpQuestion => ({
  id,
  eventId: "evt_1",
  kind: "single_choice",
  scope: "person",
  prompt: `${id} ${PROMPT}`.slice(0, 200),
  sortOrder: 0,
  rev: 0,
  retired: false,
  answerCount: 0,
  retiredSelections: 0,
  options: Array.from({ length: 8 }, (_, i) =>
    option(`${id}_${i}`, { chosen: i % 2 === 1, shownCount: i % 2 }),
  ),
  ...over,
});
const SIX = Array.from({ length: 6 }, (_, i) => question(`Q${i}`, i === 0 ? { kind: "meal" } : {}));
const OLD = question("Old", { retired: true, answerCount: 12 });
const SONG = question("Song", { kind: "text", prompt: "Which song?", options: [] });
const BUS = question("Bus", { kind: "yes_no", prompt: "The bus?", options: [], answerCount: 2 });

function open(questions: readonly RsvpQuestion[], answer?: (path: string) => unknown) {
  routeFetch(authFetch, {
    events: [
      { id: "evt_1", name: "Ceremony" },
      { id: "evt_2", name: "Reception" },
    ],
    questions: { questions },
  });
  if (answer) {
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === undefined || init.method === "GET"
        ? routed(url, init)
        : new Response(JSON.stringify(answer(url)), { status: 200 }),
    );
  }
  renderOrganiserPage({ module: "guests", sub: "questions", pageEvent: "evt_1" });
}

const editButton = () => screen.findByRole("button", { name: /^Edit “Q0/ });
const within = (el: Element) => el.getBoundingClientRect().right <= window.innerWidth;
const answersAt = (el: Element, dy: number) => {
  el.scrollIntoView({ block: "center" });
  const box = el.getBoundingClientRect();
  return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + dy);
};

describe("the Questions page, laid out", () => {
  afterEach(() => {
    cleanup();
    __resetEventsCache();
    authFetch.mockReset();
  });

  it.each(SIZES)("keeps the longest words on the page at %ipx", async (width, height) => {
    await page.viewport(width, height);
    open([...SIX, OLD]);
    const edit = await editButton();
    await document.fonts.ready;
    const spilled = () =>
      [...document.querySelectorAll("main *")]
        .filter((el) => !within(el))
        .map((el) => el.outerHTML);
    expect(spilled()).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    edit.click();
    await screen.findByRole("form");
    expect(spilled()).toEqual([]);
  });

  it("gives every action 44px on a phone", async () => {
    await page.viewport(390, 844);
    open([question("Q0"), SONG]);
    await editButton();
    const actions = () =>
      screen.getAllByRole("button", { name: /^(Edit|Retire|Delete|Add a question)/ });
    const short = () =>
      actions()
        .filter((el) => [-21, 21].some((dy) => answersAt(el, dy) !== el))
        .map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(short()).toEqual([]);
    (await editButton()).click();
    await screen.findByRole("form");
    expect(short()).toEqual([]);
  });

  it("keeps a field's own button beside it when the field has an error", async () => {
    await page.viewport(1280, 800);
    const two = [option("Beef"), option("Fish")];
    open([question("Q0", { options: two })]);
    const apart = (field: Element, action: Element) => {
      const [a, b] = [field, action].map((el) => el.getBoundingClientRect());
      return Math.abs(a!.top + a!.height / 2 - (b!.top + b!.height / 2));
    };
    (await editButton()).click();
    const added = await screen.findByRole("textbox", { name: "New choice" });
    await userEvent.fill(added, "\u200b");
    const add = screen.getByRole("button", { name: "Add choice" });
    await userEvent.click(add);
    expect(added).toBeInvalid();
    expect(apart(added, add)).toBeLessThanOrEqual(0.5);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Add a question" }));
    await userEvent.click(screen.getByRole("button", { name: "Add another choice" }));
    const third = screen.getByRole("textbox", { name: "Choice 3" });
    const remove = screen.getByRole("button", { name: "Remove choice 3" });
    await userEvent.fill(third, "\u200b");
    await userEvent.click(screen.getByRole("button", { name: "Add question" }));
    expect(third).toBeInvalid();
    expect(apart(third, remove)).toBeLessThanOrEqual(0.5);
  });

  it("keeps the keyboard where the host left it", async () => {
    await page.viewport(1280, 800);
    open([SONG, BUS], (url) => {
      if (url.endsWith("/Bus/retired")) return { question: { ...BUS, retired: true } };
      return { question: { ...SONG, prompt: "Your song?" } };
    });
    (await screen.findByRole("button", { name: "Edit “Which song?”" })).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("textbox", { name: "Question" })).toHaveFocus();
    await userEvent.keyboard("?{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit “Your song?”" })).toHaveFocus(),
    );
    screen.getByRole("button", { name: "Retire “The bus?”" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Restore “The bus?”" })).toHaveFocus(),
    );
    screen.getByRole("button", { name: "Add a question" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("radio", { name: "A meal choice" })).toHaveFocus();
    screen.getByRole("button", { name: "Cancel" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Add a question" })).toHaveFocus();
  });
});

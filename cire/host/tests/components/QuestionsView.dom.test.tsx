import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

import QuestionsView from "../../src/components/QuestionsView";
import type { QuestionOption, RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const option = (id: string, over: Partial<QuestionOption> = {}): QuestionOption => ({
  id,
  label: id,
  sortOrder: 0,
  retired: false,
  answerCount: 0,
  ...over,
});
const question = (id: string, over: Partial<RsvpQuestion> = {}): RsvpQuestion => ({
  id,
  eventId: "evt_2",
  kind: "text",
  scope: "person",
  prompt: `${id}?`,
  sortOrder: 0,
  rev: 0,
  retired: false,
  answerCount: 0,
  retiredSelections: 0,
  options: [],
  ...over,
});
const DINNER = question("Dinner", {
  kind: "meal",
  options: [option("Beef"), option("Fish"), option("Tofu", { retired: true, answerCount: 1 })],
});
const SONG = question("Song");
const BUS = question("Bus", { kind: "yes_no", scope: "household", answerCount: 3 });
const OLD = question("Hotel", { retired: true, answerCount: 2 });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

interface Write {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

let reads: string[] = [];
let writes: Write[] = [];

function serve(
  lists: () => Record<string, readonly RsvpQuestion[]>,
  answer: (write: Write) => Response = () => json({ error: "unexpected" }, 500),
) {
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/events")) {
      return json([
        { id: "evt_1", name: "Ceremony" },
        { id: "evt_2", name: "Reception" },
      ]);
    }
    const path = url.split("/rsvp-questions")[1] ?? "";
    if ((init?.method ?? "GET") === "GET") {
      const eventId = new URLSearchParams(path.slice(1)).get("event") ?? "";
      reads.push(eventId);
      return json({ questions: lists()[eventId] ?? [] });
    }
    const write = {
      method: init?.method ?? "",
      path,
      body: JSON.parse(String(init?.body ?? "{}")) as Write["body"],
    };
    writes.push(write);
    return answer(write);
  });
}

function show(over: Partial<Parameters<typeof QuestionsView>[0]> = {}) {
  return render(() => (
    <QuestionsView weddingId="wed_a" tier="gold" canEdit canManage event="evt_2" {...over} />
  ));
}

const live = () => screen.findByRole("list", { name: "Questions for Reception" });
const retired = () => screen.getByRole("list", { name: "Retired questions for Reception" });
const button = (name: string | RegExp) => screen.queryByRole("button", { name });
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const type = (name: string | RegExp, value: string) =>
  fireEvent.input(screen.getByRole("textbox", { name }), { target: { value } });
const WRITE_CONTROL = /^(Edit|Retire|Restore|Delete|Add|Save|Reorder|Move)\b/;

describe("the Questions page", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    reads = [];
    writes = [];
  });

  it.each([
    ["a viewer", { canEdit: false, canManage: false }, /^$/, 0],
    ["an editor below Gold", { tier: "ivory", canManage: false }, /An owner can upgrade/, 0],
    ["an owner below Gold", { tier: "ivory" }, /Upgrade to Gold/, 1],
  ] as const)(
    "gives %s the list and nothing to change it with",
    async (_who, props, words, offers) => {
      serve(() => ({ evt_2: [DINNER, BUS, OLD] }));
      show(props);
      const list = await live();
      expect(list).toHaveTextContent("Dinner?");
      expect(list).toHaveTextContent("3 answers");
      expect(retired()).toHaveTextContent("Hotel?");
      expect(button(WRITE_CONTROL)).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryAllByRole("button", { name: "Upgrade to Gold" })).toHaveLength(offers);
      const plan = screen.queryAllByText(/Gold/).map((line) => line.textContent);
      expect(plan.join(" ")).toMatch(words);
    },
  );

  it("keeps an answered question's words and offers to retire it", async () => {
    serve(
      () => ({ evt_2: [DINNER, BUS, SONG] }),
      ({ body }) => json({ question: { ...BUS, retired: body.retired } }),
    );
    show();
    await live();
    expect(button("Edit “Bus?”")).toBeNull();
    expect(button("Delete “Bus?”")).toBeNull();
    expect(button("Edit “Song?”")).not.toBeNull();
    expect(button("Delete “Song?”")).not.toBeNull();

    await press("Edit “Dinner?”");
    const editor = screen.getByRole("form", { name: "Edit “Dinner?”" });
    expect(within(editor).getByText("1 answer chose this")).toBeVisible();
    expect(button("Delete choice “Beef”")).not.toBeNull();
    expect(button("Delete choice “Tofu”")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Words of “Tofu”" })).toBeNull();

    await press("Retire “Bus?”");
    await waitFor(() => expect(retired()).toHaveTextContent("Bus?"));
    expect(writes).toEqual([{ method: "PUT", path: "/Bus/retired", body: { retired: true } }]);
    expect(screen.getByText(/Anyone who answered still sees their answer/)).toBeVisible();
  });

  it("reads the list again when a question was answered since, and locks its words", async () => {
    let answered = false;
    serve(
      () => ({ evt_2: [{ ...SONG, answerCount: answered ? 1 : 0 }] }),
      () => {
        answered = true;
        return json({ error: "question_answered" }, 409);
      },
    );
    show();
    await press("Edit “Song?”");
    type("Question", "Which song?");
    await press("Save question");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Someone has answered this/);
    expect(writes).toEqual([{ method: "PATCH", path: "/Song", body: { prompt: "Which song?" } }]);
    await waitFor(() => expect(reads).toEqual(["evt_2", "evt_2"]));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull());
    expect(button("Delete “Song?”")).toBeNull();
  });

  it("never starts a second meal question, and adds another kind", async () => {
    serve(
      () => ({ evt_2: [DINNER] }),
      ({ body }) =>
        json({ question: question("New", { prompt: String(body.prompt), kind: "yes_no" }) }),
    );
    show();
    await press("Add a question");
    const kinds = screen.getByRole("radiogroup", { name: "Answer" });
    expect(within(kinds).getByRole("radio", { name: "A meal choice" })).toBeDisabled();
    expect(screen.getByText(/already asks for a meal choice/)).toBeVisible();
    fireEvent.click(within(kinds).getByRole("radio", { name: "Yes or no" }));
    fireEvent.click(screen.getByRole("radio", { name: "The household, once" }));
    type("Question", "Bus?");
    await press("Add question");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      method: "POST",
      path: "",
      body: { eventId: "evt_2", kind: "yes_no", scope: "household", prompt: "Bus?" },
    });
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Questions for Reception" })).toHaveTextContent(
        "Bus?",
      ),
    );
    expect(screen.queryByRole("form")).toBeNull();
  });

  it.each([
    ["six live questions", Array.from({ length: 6 }, (_, i) => question(`Q${i}`)), /at most 6/],
    [
      "thirty in all",
      Array.from({ length: 30 }, (_, i) => question(`Q${i}`, { retired: i > 0, answerCount: i })),
      /has had 30/,
    ],
  ])("starts no other question past %s", async (_what, list, words) => {
    serve(() => ({ evt_2: [...list, ...(list.length === 6 ? [OLD] : [])] }));
    show();
    await live();
    expect(button("Add a question")).toBeNull();
    expect(screen.getAllByText(words)[0]).toBeVisible();
    expect(button(/^Restore “Hotel/)).toBeNull();
  });

  it("brings no second meal back, and offers no ninth choice", async () => {
    const full = { ...DINNER, options: Array.from({ length: 8 }, (_, i) => option(`Dish ${i}`)) };
    const lunch = question("Lunch", { kind: "meal", retired: true, answerCount: 1 });
    serve(() => ({ evt_2: [full, lunch, OLD] }));
    show();
    await press("Edit “Dinner?”");
    expect(button("Restore “Lunch?”")).toBeNull();
    expect(button("Restore “Hotel?”")).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: "New choice" })).toBeNull();
    expect(screen.getByText(/at most 8 choices at a time/)).toBeVisible();
  });

  it.each([
    ["evt_2", "evt_2", "Ceremony", "evt_1"],
    ["evt_gone", "evt_1", "Reception", "evt_2"],
    [undefined, "evt_1", "Reception", "evt_2"],
  ])("opens on the event the address names: %s reads %s", async (event, shown, tab, other) => {
    const onEvent = vi.fn();
    serve(() => ({ evt_1: [SONG], evt_2: [SONG] }));
    show({ event, onEvent });
    await screen.findByText("Song?");
    expect(reads).toEqual([shown]);
    fireEvent.click(screen.getByRole("tab", { name: tab }));
    expect(onEvent).toHaveBeenCalledWith(other);
    await waitFor(() => expect(reads).toEqual([shown, other]));
  });
});

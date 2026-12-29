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
import { __resetEventsCache } from "../../src/lib/events-store";
import type { QuestionOption, RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { deferred } from "../test-support/deferred";
import { authFetchMock, redirectSpy, resetOrganiserMocks, toastError } from "../test-support/mocks";

const option = (id: string, over: Partial<QuestionOption> = {}): QuestionOption => ({
  id,
  label: id,
  sortOrder: 0,
  retired: false,
  chosen: false,
  shownCount: 0,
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
  options: [
    option("Beef"),
    option("Fish"),
    option("Tofu", { retired: true, chosen: true, shownCount: 1 }),
  ],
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
  answer: (write: Write) => Response | Promise<Response> = () => json({ error: "unexpected" }, 500),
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
    __resetEventsCache();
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

  it("keeps a choice's words when the only answer to choose it is one the couple may not read, with no number", async () => {
    const hidden = option("Beef", { chosen: true, shownCount: 0 });
    serve(() => ({ evt_2: [{ ...DINNER, answerCount: 1, options: [hidden, option("Fish")] }] }));
    show();
    await live();
    await press("Edit “Dinner?”");
    const editor = screen.getByRole("form", { name: "Edit “Dinner?”" });
    expect(within(editor).getByText("Someone chose this")).toBeVisible();
    expect(button("Delete choice “Beef”")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Words of “Beef”" })).toBeNull();
    expect(button("Delete choice “Fish”")).not.toBeNull();
  });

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
    ["evt_2", ["evt_2"], "Ceremony", "evt_1"],
    ["evt_gone", ["evt_gone", "evt_1"], "Reception", "evt_2"],
    [undefined, ["evt_1"], "Reception", "evt_2"],
  ])("opens on the event the address names: %s reads %o", async (event, first, tab, other) => {
    const onEvent = vi.fn();
    serve(() => ({ evt_1: [SONG], evt_2: [SONG] }));
    show({ event, onEvent });
    await screen.findByText("Song?");
    expect(reads).toEqual(first);
    fireEvent.click(screen.getByRole("tab", { name: tab }));
    expect(onEvent).toHaveBeenCalledWith(other);
    await waitFor(() => expect(reads).toEqual([...first, other]));
  });

  it("reads the questions the address names while the events are still out", async () => {
    const events = deferred<void>();
    serve(() => ({ evt_1: [BUS], evt_2: [SONG] }));
    const served = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/events")) await events.promise;
      return served(url, init);
    });
    show();
    await waitFor(() => expect(reads).toEqual(["evt_2"]));
    events.resolve();
    expect(await live()).toHaveTextContent("Song?");
    expect(reads).toEqual(["evt_2"]);
    fireEvent.click(screen.getByRole("tab", { name: "Ceremony" }));
    expect(await screen.findByText("Bus?")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Reception" }));
    await waitFor(() => expect(reads).toEqual(["evt_2", "evt_1", "evt_2"]));
  });

  describe("changing what is asked", () => {
    const PLATES = question("Plates", {
      kind: "single_choice",
      options: [
        option("Beef"),
        option("Fish"),
        option("Tofu", { retired: true, chosen: true, shownCount: 1 }),
      ],
    });
    const prompts = (list: HTMLElement) =>
      within(list)
        .getAllByText(/\?$/)
        .map((words) => words.textContent);

    const rewriteAll = async () => {
      await press("Edit “Plates?”");
      type("Question", "Which plate?");
      type("Words of “Beef”", "Lamb");
      type("New choice", "Duck");
      await press("Save question");
    };
    const REWRITES = [
      { method: "PATCH", path: "/Plates", body: { prompt: "Which plate?" } },
      { method: "PATCH", path: "/Plates/options/Beef", body: { label: "Lamb" } },
      { method: "POST", path: "/Plates/options", body: { label: "Duck" } },
    ];

    it("sends each change of one save in turn, then closes", async () => {
      serve(
        () => ({ evt_2: [PLATES] }),
        () => json({ question: PLATES }),
      );
      show();
      await rewriteAll();
      await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
      expect(writes).toEqual(REWRITES);
    });

    it("sends no change past one that was refused, and keeps the rest", async () => {
      serve(
        () => ({ evt_2: [PLATES] }),
        () =>
          writes.length > 1
            ? json({ error: "option_answered" }, 409)
            : json({ question: { ...PLATES, prompt: "Which plate?" } }),
      );
      show();
      await rewriteAll();
      expect(await screen.findByRole("alert")).toHaveTextContent(/Someone has chosen this/);
      await waitFor(() => expect(reads).toHaveLength(2));
      expect(writes).toEqual(REWRITES.slice(0, 2));
      expect(screen.getByRole("textbox", { name: "New choice" })).toHaveValue("Duck");
      expect(screen.getByRole("textbox", { name: "Words of “Beef”" })).toHaveValue("Lamb");
    });

    it("retires, restores and deletes one choice at once", async () => {
      serve(
        () => ({ evt_2: [PLATES] }),
        () => json({ question: PLATES }),
      );
      show();
      await press("Edit “Plates?”");
      await press("Retire choice “Fish”");
      await press("Restore choice “Tofu”");
      await press("Delete choice “Beef”");
      type("New choice", "Duck");
      await press("Add choice");
      await waitFor(() => expect(writes).toHaveLength(4));
      expect(writes.map(({ method, path }) => `${method} ${path}`).toSorted()).toEqual([
        "DELETE /Plates/options/Beef",
        "POST /Plates/options",
        "PUT /Plates/options/Fish/retired",
        "PUT /Plates/options/Tofu/retired",
      ]);
      expect(writes.map(({ body }) => body.retired)).toEqual(expect.arrayContaining([true, false]));
    });

    it("saves no edit that says nothing, or the same thing", async () => {
      serve(() => ({ evt_2: [PLATES] }));
      show();
      await press("Edit “Plates?”");
      type("Question", "Which plate?");
      type("Question", "Plates?");
      expect(button("Save question")).toBeNull();
      type("Words of “Fish”", " ");
      await press("Save question");
      expect(screen.getByRole("textbox", { name: "Words of “Fish”" })).toBeInvalid();
      type("Words of “Fish”", "Fish");
      type("New choice", "x".repeat(81));
      await press("Add choice");
      expect(screen.getByRole("textbox", { name: "New choice" })).toBeInvalid();
      expect(writes).toEqual([]);
    });

    it("deletes a question nobody has answered, and puts back one it could not", async () => {
      const BAND = question("Band");
      let status = 409;
      serve(
        () => ({ evt_2: [BAND, BUS] }),
        () => (status === 409 ? json({ error: "question_answered" }, 409) : json({ ok: true })),
      );
      show();
      await live();
      await press("Delete “Band?”");
      expect(await screen.findByRole("alert")).toHaveTextContent(/Someone has answered this/);
      expect(prompts(await live())).toEqual(["Band?", "Bus?"]);
      status = 200;
      await press("Delete “Band?”");
      await waitFor(async () => expect(prompts(await live())).toEqual(["Bus?"]));
      expect(writes.map(({ method, path }) => `${method} ${path}`)).toEqual([
        "DELETE /Band",
        "DELETE /Band",
      ]);
    });

    it("sends every question in its new order, and reads the list again when refused", async () => {
      let refuse = false;
      serve(
        () => ({ evt_2: [SONG, OLD, BUS] }),
        () => (refuse ? json({ error: "Internal error" }, 500) : json({ ok: true })),
      );
      show();
      await live();
      const move = (key: string) =>
        fireEvent.keyDown(screen.getByRole("button", { name: /^Reorder Song/ }), { key });
      move("ArrowDown");
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]).toEqual({
        method: "PUT",
        path: "/order",
        body: { eventId: "evt_2", orderedIds: ["Bus", "Hotel", "Song"] },
      });
      expect(prompts(await live())).toEqual(["Bus?", "Song?"]);
      expect(reads).toHaveLength(1);
      refuse = true;
      move("ArrowUp");
      await waitFor(() => expect(reads).toHaveLength(2));
      expect(await screen.findByRole("alert")).toBeVisible();
      expect(writes).toHaveLength(2);
    });

    it("puts a choice back when its delete is refused, and says why", async () => {
      serve(
        () => ({ evt_2: [PLATES] }),
        () => json({ error: "option_answered" }, 409),
      );
      show();
      await press("Edit “Plates?”");
      await press("Delete choice “Fish”");
      expect(await screen.findByRole("alert")).toHaveTextContent(/Someone has chosen this/);
      expect(screen.getByRole("textbox", { name: "Words of “Fish”" })).toBeVisible();
    });

    it("sends one more order for the moves made while the last was out", async () => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_2: [SONG, question("Dress"), BUS] }),
        () => (writes.length === 1 ? slow.promise : json({ ok: true })),
      );
      show();
      await live();
      const down = (name: RegExp) =>
        fireEvent.keyDown(screen.getByRole("button", { name }), { key: "ArrowDown" });
      down(/^Reorder Song/);
      await waitFor(() => expect(writes).toHaveLength(1));
      down(/^Reorder Song/);
      down(/^Reorder Dress/);
      expect(prompts(await live())).toEqual(["Bus?", "Dress?", "Song?"]);
      slow.resolve(json({ ok: true }));
      await waitFor(() => expect(writes).toHaveLength(2));
      await press("Retire “Bus?”");
      await waitFor(() => expect(writes.at(-1)?.body).toEqual({ retired: true }));
      expect(writes.map(({ body }) => body.orderedIds)).toEqual([
        ["Dress", "Song", "Bus"],
        ["Bus", "Dress", "Song"],
        undefined,
      ]);
    });

    describe("a draft carried to another event", () => {
      const draft = async (kind: string, prompt: string) => {
        await press("Add a question");
        fireEvent.click(screen.getByRole("radio", { name: kind }));
        type("Question", prompt);
      };
      const reception = async () => {
        fireEvent.click(screen.getByRole("tab", { name: "Reception" }));
        await live();
      };

      it("is asked at the event now shown", async () => {
        serve(
          () => ({ evt_1: [], evt_2: [SONG] }),
          () => json({ question: question("Hymn") }),
        );
        show({ event: "evt_1" });
        await draft("A short answer", "Hymn?");
        await reception();
        await press("Add question");
        await waitFor(() => expect(writes).toHaveLength(1));
        expect(writes[0]?.body).toMatchObject({ eventId: "evt_2", prompt: "Hymn?" });
      });

      it("is not sent where a meal is asked for already", async () => {
        serve(() => ({ evt_1: [], evt_2: [DINNER] }));
        show({ event: "evt_1" });
        await draft("A meal choice", "Lunch?");
        type("Choice 1", "Pie");
        type("Choice 2", "Soup");
        await reception();
        await press("Add question");
        expect(await screen.findByRole("alert")).toHaveTextContent(
          /already asks for a meal choice/,
        );
        expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Lunch?");
        expect(writes).toEqual([]);
      });
    });

    it("closes an edit of a question that has gone", async () => {
      let gone = false;
      serve(
        () => ({ evt_2: gone ? [BUS] : [SONG, BUS] }),
        () => {
          gone = true;
          return json({ error: "question_not_found" }, 404);
        },
      );
      show();
      await press("Edit “Song?”");
      type("Question", "Which song?");
      await press("Save question");
      expect(await screen.findByRole("alert")).toHaveTextContent(/has been deleted/);
      expect(screen.queryByRole("form")).toBeNull();
      await waitFor(async () => expect(prompts(await live())).toEqual(["Bus?"]));
    });

    it("starts a meal with the choices written, and not with one", async () => {
      serve(
        () => ({ evt_2: [SONG] }),
        () => json({ question: DINNER }),
      );
      show();
      await press("Add a question");
      await press("Add question");
      expect(screen.getByRole("textbox", { name: "Question" })).toBeInvalid();
      type("Question", "Dinner?");
      type("Choice 2", "Fish");
      await press("Add question");
      expect(writes).toEqual([]);
      await press("Add another choice");
      type("Choice 3", "Beef");
      await press("Add question");
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]?.body).toEqual({
        eventId: "evt_2",
        kind: "meal",
        scope: "person",
        prompt: "Dinner?",
        options: ["Fish", "Beef"],
      });
    });

    it("asks a household for one choice, without the one taken out, and asks once", async () => {
      const slow = deferred<Response>();
      serve(() => ({ evt_2: [] }));
      const served = authFetchMock.getMockImplementation()!;
      authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
        const answer = served(url, init);
        return init?.method === "POST" ? slow.promise : answer;
      });
      show();
      await press("Add a question");
      fireEvent.click(screen.getByRole("radio", { name: "One choice from a list" }));
      fireEvent.click(screen.getByRole("radio", { name: "The household, once" }));
      type("Question", "Which bus?");
      await press("Add another choice");
      type("Choice 1", "Early");
      type("Choice 2", "Noon");
      type("Choice 3", "L".repeat(81));
      await press("Add question");
      expect(screen.getByRole("textbox", { name: "Choice 3" })).toBeInvalid();
      expect(writes).toEqual([]);
      type("Choice 3", "Late");
      await press("Remove choice 2");
      await press("Add question");
      await waitFor(() => expect(writes).toHaveLength(1));
      fireEvent.submit(screen.getByRole("form"));
      slow.resolve(json({ question: PLATES }));
      await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
      expect(writes).toHaveLength(1);
      expect(writes[0]?.body).toEqual({
        eventId: "evt_2",
        kind: "single_choice",
        scope: "household",
        prompt: "Which bus?",
        options: ["Early", "Late"],
      });
    });

    it("offers no other choice once a question has had as many as it can hold", async () => {
      const worn = Array.from({ length: 20 }, (_, i) =>
        option(`Bus ${i}`, { retired: i > 1, chosen: true, shownCount: 1 }),
      );
      serve(() => ({ evt_2: [{ ...PLATES, options: worn }] }));
      show();
      await press("Edit “Plates?”");
      expect(screen.getByText(/has had 20 choices/)).toBeVisible();
      expect(screen.queryByRole("textbox", { name: "New choice" })).toBeNull();
    });

    it("keeps what was written when the question is refused", async () => {
      serve(
        () => ({ evt_2: [] }),
        () => json({ error: "question_limit" }, 409),
      );
      show();
      await press("Add a question");
      fireEvent.click(screen.getByRole("radio", { name: "A short answer" }));
      type("Question", "Song?");
      await press("Add question");
      expect(await screen.findByRole("alert")).toHaveTextContent(/at most 6/);
      expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Song?");
    });
  });

  describe("an answer that lands late", () => {
    const MUSIC = question("Music");
    const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
    const saveSong = async () => {
      await press("Edit “Song?”");
      type("Question", "Which song?");
      await press("Save question");
      await waitFor(() => expect(writes).toHaveLength(1));
    };

    it.each([
      ["saved", { question: { ...SONG, prompt: "Which song?" } }, 200, /^Which song\?$/],
      ["gone", { error: "question_not_found" }, 404, /has been deleted/],
    ])("leaves another question's edit as it was: %s", async (_how, body, status, words) => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_2: [SONG, MUSIC] }),
        () => slow.promise,
      );
      show();
      await saveSong();
      await press("Edit “Music?”");
      type("Question", "Which music?");
      const field = screen.getByRole("textbox", { name: "Question" });
      field.focus();
      slow.resolve(json(body, status));
      expect(await screen.findByText(words)).toBeVisible();
      await new Promise(requestAnimationFrame);
      expect(screen.getByRole("form", { name: "Edit “Music?”" })).toBeVisible();
      expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Which music?");
      expect(screen.getByRole("textbox", { name: "Question" })).toHaveFocus();
    });

    it("leaves the same question's edit as it was when it was opened again", async () => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_2: [SONG] }),
        () => slow.promise,
      );
      show();
      await saveSong();
      await press("Cancel");
      expect(screen.queryByRole("form")).toBeNull();
      await press("Edit “Song?”");
      const field = () => screen.getByRole("textbox", { name: "Question" });
      type("Question", "Whose song?");
      field().focus();
      slow.resolve(json({ question: { ...SONG, prompt: "Which song?" } }));
      expect(await screen.findByRole("form", { name: "Edit “Which song?”" })).toBeVisible();
      await new Promise(requestAnimationFrame);
      expect(field()).toHaveValue("Whose song?");
      expect(field()).toHaveFocus();
      await press("Cancel");
      expect(screen.queryByRole("form")).toBeNull();
      expect(button("Edit “Which song?”")).toHaveFocus();
    });

    it("saves an edit and leaves the focus in the new question's form", async () => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_2: [SONG] }),
        () => slow.promise,
      );
      show();
      await press("Add a question");
      await press("Edit “Song?”");
      const editor = screen.getByRole("form", { name: "Edit “Song?”" });
      fireEvent.input(within(editor).getByRole("textbox", { name: "Question" }), {
        target: { value: "Which song?" },
      });
      fireEvent.submit(editor);
      await waitFor(() => expect(writes).toHaveLength(1));
      const field = screen
        .getAllByRole("textbox", { name: "Question" })
        .find((box) => !editor.contains(box))!;
      field.focus();
      slow.resolve(json({ question: { ...SONG, prompt: "Which song?" } }));
      expect(await screen.findByRole("button", { name: "Edit “Which song?”" })).toBeVisible();
      await new Promise(requestAnimationFrame);
      expect(field).toHaveFocus();
    });

    it("adds a choice and leaves the focus in the new question's form", async () => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_2: [DINNER] }),
        () => slow.promise,
      );
      show();
      await press("Add a question");
      await press("Edit “Dinner?”");
      type("New choice", "Duck");
      await press("Add choice");
      await waitFor(() => expect(writes).toHaveLength(1));
      const editor = screen.getByRole("form", { name: "Edit “Dinner?”" });
      const field = screen
        .getAllByRole("textbox", { name: "Question" })
        .find((box) => !editor.contains(box))!;
      field.focus();
      slow.resolve(json({ question: DINNER }));
      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "New choice" })).toHaveValue(""),
      );
      await new Promise(requestAnimationFrame);
      expect(field).toHaveFocus();
    });

    it.each([
      ["leaves the focus on another event's tab", true],
      ["puts a focus nobody holds on the button that adds another", false],
    ])("adds a question and %s", async (_what, moves) => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_1: [DINNER], evt_2: [SONG] }),
        () => slow.promise,
      );
      show({ event: "evt_1" });
      expect(await screen.findByText("Dinner?")).toBeVisible();
      tab("Reception");
      await live();
      await press("Add a question");
      fireEvent.click(screen.getByRole("radio", { name: "A short answer" }));
      type("Question", "Music?");
      await press("Add question");
      await waitFor(() => expect(writes).toHaveLength(1));
      const ceremony = screen.getByRole("tab", { name: "Ceremony" });
      if (moves) {
        fireEvent.click(ceremony);
        ceremony.focus();
      }
      slow.resolve(json({ question: MUSIC }));
      await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
      await new Promise(requestAnimationFrame);
      expect(moves ? ceremony : button("Add a question")).toHaveFocus();
    });

    it("leaves an edit opened while a new question was being added", async () => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_2: [SONG] }),
        () => slow.promise,
      );
      show();
      await press("Add a question");
      fireEvent.click(screen.getByRole("radio", { name: "A short answer" }));
      type("Question", "Music?");
      await press("Add question");
      await press("Edit “Song?”");
      const editor = () => within(screen.getByRole("form", { name: "Edit “Song?”" }));
      editor().getByRole("textbox", { name: "Question" }).focus();
      slow.resolve(json({ question: MUSIC }));
      expect(await screen.findByRole("button", { name: "Edit “Music?”" })).toBeVisible();
      expect(editor().getByRole("textbox", { name: "Question" })).toHaveFocus();
    });

    it("says a refusal in a toast once its event is no longer shown", async () => {
      const slow = deferred<Response>();
      serve(
        () => ({ evt_1: [], evt_2: [SONG] }),
        () => slow.promise,
      );
      show();
      await saveSong();
      tab("Ceremony");
      slow.resolve(json({ error: "question_not_found" }, 404));
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith("Reception: That question has been deleted."),
      );
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it.each([
      [
        "fails",
        async () => json({ error: "Internal error" }, 500),
        async () => {
          await press("Try again");
          expect(await screen.findByText("Music?")).toBeVisible();
        },
      ],
      [
        "finds no session",
        async () => {
          throw new Error("AuthExpiredError");
        },
        () => waitFor(() => expect(redirectSpy).toHaveBeenCalled()),
      ],
    ])(
      "never waits for good on a read that a write held up and that %s",
      async (_how, again, answered) => {
        const slow = deferred<Response>();
        serve(
          () => ({ evt_1: [MUSIC], evt_2: [SONG] }),
          () => slow.promise,
        );
        const served = authFetchMock.getMockImplementation()!;
        let ceremonyReads = 0;
        authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
          if (url.endsWith("event=evt_1")) ceremonyReads += 1;
          return url.endsWith("event=evt_1") && ceremonyReads === 2 ? again() : served(url, init);
        });
        show();
        await saveSong();
        tab("Ceremony");
        await waitFor(() => expect(reads).toEqual(["evt_2", "evt_1"]));
        slow.resolve(json({ question: SONG }));
        await answered();
      },
    );
  });

  it.each([
    [500, "Internal error", /Could not load this event's questions/],
    [404, "event_not_found", /event/],
  ])("says a read answered %i %s, and reads again when asked", async (status, error, words) => {
    let up = false;
    serve(() => ({ evt_2: [SONG] }));
    const served = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      up || !url.includes("/rsvp-questions") ? served(url, init) : json({ error }, status),
    );
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(button("Add a question")).toBeNull();
    up = true;
    await press("Try again");
    expect(await live()).toHaveTextContent("Song?");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["events", false],
    ["questions", false],
    ["a write", false],
    ["events", true],
    ["questions", true],
    ["a write", true],
  ])("sends a host whose session ended at %s to sign in (answered: %s)", async (at, answered) => {
    const expired = async () => {
      if (answered) return json({ error: "Unauthorized" }, 401);
      throw new Error("AuthExpiredError");
    };
    serve(() => ({ evt_2: [SONG] }));
    const served = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const read = url.endsWith("/events") ? "events" : "questions";
      const here = (init?.method ?? "GET") === "GET" ? read : "a write";
      return here === at ? expired() : served(url, init);
    });
    show();
    if (at === "a write") await press("Retire “Song?”");
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("says the events could not be read", async () => {
    authFetchMock.mockImplementation(async () => json({}, 500));
    show();
    expect(await screen.findByText(/Could not load events/)).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
  });
});

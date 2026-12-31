import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import ChecklistView from "../../src/components/ChecklistView";
import { FilterSelect } from "../../src/components/FilterField";
import PeoplePicker, { type PersonChoice } from "../../src/components/PeoplePicker";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { createChecklistServer, seat, taskRow, WEDDING } from "../test-support/checklist-server";
import { expectReadable } from "../test-support/painted";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";

const WIDTHS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 800 },
] as const;

const person = (name: string, more: Partial<PersonChoice> = {}): PersonChoice => ({
  value: name.toLowerCase(),
  label: name,
  seat: seat(name),
  ...more,
});

const ANA = person("Ana Okafor", { value: "ana", aside: "(you)" });
const SAM = person("Sam Lee", { value: "sam" });
const CROWD = [
  ANA,
  SAM,
  ...Array.from({ length: 18 }, (_, i) => person(`Person ${String.fromCharCode(65 + i)}`)),
];

const list = () => screen.findByRole("listbox");
const noList = () =>
  waitFor(() => {
    expect(screen.queryByRole("listbox")).toBeNull();
  });

function drawAssign(choices: readonly PersonChoice[], held: string[] = []) {
  const [values, setValues] = createSignal<readonly string[]>(held);
  const toggled = vi.fn((value: string) => {
    setValues((now) =>
      now.includes(value) ? now.filter((other) => other !== value) : [...now, value],
    );
  });
  render(() => (
    <div data-testid="row" style={{ width: "340px", "max-width": "100%" }}>
      <PeoplePicker
        label="Who"
        choices={choices}
        values={values()}
        onToggle={toggled}
        none="Nobody yet"
      />
    </div>
  ));
  return { toggled, button: () => screen.getByRole("combobox", { name: /^Who: / }) };
}

function drawFilter(choices: readonly PersonChoice[]) {
  const [value, setValue] = createSignal("all");
  const chosen = vi.fn((next: string) => {
    setValue(next);
  });
  render(() => (
    <PeoplePicker label="Whose tasks" choices={choices} value={value()} onChange={chosen} />
  ));
  return { chosen, button: () => screen.getByRole("combobox", { name: /^Whose tasks: / }) };
}

const EVERYONE: PersonChoice = { value: "all", label: "Everyone", count: 3 };

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
});

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  authFetch.mockReset();
  window.scrollTo(0, 0);
});

for (const viewport of WIDTHS) {
  describe(`the people picker at ${viewport.name}px`, () => {
    beforeEach(() => page.viewport(viewport.width, viewport.height));

    it("says its label and the one choice, with what is left to do", () => {
      drawFilter([EVERYONE, { ...ANA, count: 1 }]);
      expect(
        screen.queryByRole("combobox", { name: "Whose tasks: Everyone, 3 to do" }),
      ).not.toBeNull();
    });

    it("says everyone who is on it, and says when nobody is", async () => {
      const { button } = drawAssign([ANA, SAM], ["ana", "sam"]);
      expect(button()).toHaveAccessibleName("Who: Ana Okafor (you) and Sam Lee");
      await userEvent.click(button());
      await userEvent.click(within(await list()).getByRole("option", { name: /^Ana Okafor/ }));
      await userEvent.click(within(await list()).getByRole("option", { name: /^Sam Lee/ }));
      expect(button()).toHaveAccessibleName("Who: Nobody yet");
    });

    it.each([
      { people: 7, fields: 0 },
      { people: 8, fields: 1 },
    ])("draws $fields search fields for $people people", async ({ people, fields }) => {
      const { button } = drawFilter([
        EVERYONE,
        ...CROWD.slice(0, people),
        { value: "none", label: "Nobody yet", count: 0 },
      ]);
      await userEvent.click(button());
      await list();
      expect(document.querySelectorAll("input")).toHaveLength(fields);
    });

    it.each(["sam", "SAM", "sám"])("leaves Sam alone when %s is typed", async (typed) => {
      const { button } = drawAssign(CROWD);
      await userEvent.click(button());
      const search = document.querySelector("input")!;
      await userEvent.click(search);
      await userEvent.keyboard(typed);
      await waitFor(() =>
        expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
          expect.stringContaining("Sam Lee"),
        ]),
      );
    });

    it("closes on a filter's choice, and gives its button focus", async () => {
      const { chosen, button } = drawFilter([EVERYONE, { ...SAM, count: 2 }]);
      await userEvent.click(button());
      await userEvent.click(within(await list()).getByRole("option", { name: /^Sam Lee/ }));
      await noList();
      expect(chosen.mock.calls).toEqual([["sam"]]);
      expect(document.activeElement).toBe(button());
      expect(button()).toHaveAccessibleName("Whose tasks: Sam Lee, 2 to do");
    });

    it("stays open as a person is put on, and says so once", async () => {
      const { toggled, button } = drawAssign([ANA, SAM], ["ana"]);
      await userEvent.click(button());
      await userEvent.click(within(await list()).getByRole("option", { name: /^Sam Lee/ }));
      expect(toggled.mock.calls).toEqual([["sam"]]);
      const options = within(await list()).getAllByRole("option");
      expect(options.map((option) => option.getAttribute("aria-selected"))).toEqual([
        "true",
        "true",
      ]);
    });

    it("closes on Escape with focus on its button", async () => {
      const { toggled, button } = drawAssign([ANA, SAM]);
      await userEvent.click(button());
      await list();
      await userEvent.keyboard("{Escape}");
      await noList();
      expect(document.activeElement).toBe(button());
      expect(toggled).not.toHaveBeenCalled();
    });

    it("scrolls twenty people inside the list, and never the page", async () => {
      const { button } = drawAssign(CROWD);
      await userEvent.click(button());
      const box = await list();
      const last = within(box).getAllByRole("option").at(-1)!;
      await userEvent.keyboard("{End}");
      if (document.activeElement instanceof HTMLInputElement)
        last.scrollIntoView({ block: "nearest" });
      await waitFor(() => {
        const [outer, inner] = [box.getBoundingClientRect(), last.getBoundingClientRect()];
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom + 0.5);
      });
      expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
      expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(viewport.height);
      expect(window.scrollY).toBe(0);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(viewport.width);
    });

    it("keeps its button to one line inside its row, whoever is on it", async () => {
      const long = person("Maximiliana Alexandrina Featherstonehaugh-Okonkwo of Wagga Wagga", {
        value: "max",
        aside: "@maximiliana_featherstonehaugh (helper)",
      });
      const { button } = drawAssign([ANA, SAM]);
      const oneLine = button().getBoundingClientRect().height;
      cleanup();
      const crowd = drawAssign([long, ...CROWD], ["max", ...CROWD.map((one) => one.value)]);
      const box = crowd.button().getBoundingClientRect();
      const row = screen.getByTestId("row").getBoundingClientRect();
      expect(box.height).toBe(oneLine);
      expect(box.right).toBeLessThanOrEqual(row.right + 0.5);
      expect(crowd.button().scrollWidth).toBeLessThanOrEqual(crowd.button().clientWidth);
      expect(crowd.button().querySelectorAll("[data-face]")).toHaveLength(3);
      expect(crowd.button().textContent).toContain("+18");
    });

    it("takes another pick while one is still on its way", async () => {
      const server = createChecklistServer([taskRow({ dueAt: "2099-01-01" })]);
      server.state.hosts = [seat("Ana"), seat("Sam")];
      server.state.viewerHostId = "whost_ana";
      let answerNow!: () => void;
      const held = new Promise<void>((done) => {
        answerNow = done;
      });
      const waiting: Promise<Response>[] = [];
      server.answer((request) => {
        if (request.method !== "PUT" || waiting.length > 0) return undefined;
        const answer = held.then(() =>
          Response.json({ task: { ...server.state.tasks[0], assigneeHostIds: ["whost_ana"] } }),
        );
        waiting.push(answer);
        return answer;
      });
      authFetch.mockImplementation(server.authFetch);
      render(() => <ChecklistView weddingId={WEDDING} canEdit />);
      await userEvent.click(await screen.findByRole("button", { name: /^January/ }));
      await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
      await userEvent.click(await screen.findByRole("combobox", { name: "Who: Nobody yet" }));
      await userEvent.click(within(await list()).getByRole("option", { name: /^Ana/ }));
      await userEvent.click(within(await list()).getByRole("option", { name: /^Sam/ }));
      const button = () => screen.getByRole("combobox", { name: /^Who: / });
      expect(button()).toHaveAccessibleName("Who: Ana (you) and Sam");
      answerNow();
      await waitFor(() => expect(button().getAttribute("aria-busy")).toBeNull());
      expect(server.writes()).toEqual([
        ["PUT /tasks/tsk_1/assignees/whost_ana", null],
        ["PUT /tasks/tsk_1/assignees/whost_sam", null],
      ]);
      expect(button()).toHaveAccessibleName("Who: Ana (you) and Sam");
      await settle();
    });
  });
}

describe("the people search in a contrast theme", () => {
  it("draws a solid 2px outline on keyboard focus", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    try {
      const { button } = drawAssign(CROWD);
      button().focus();
      await userEvent.keyboard("{Enter}");
      const search = await screen.findByRole("combobox", { name: "Find a person" });
      await waitFor(() => expect(document.activeElement).toBe(search));
      expect(search.matches(":focus-visible")).toBe(true);
      const style = getComputedStyle(search);
      expect([style.outlineStyle, style.outlineWidth]).toEqual(["solid", "2px"]);
    } finally {
      await commands.emulateMedia({ forcedColors: "none" });
    }
  });
});

describe("the button as a filter", () => {
  const STEPS = [
    { width: 390, height: 28, text: 0.82 },
    { width: 1280, height: 28, text: 0.82 },
    { width: 1440, height: 32, text: 0.82 },
    { width: 1840, height: 36, text: 0.88 },
    { width: 2480, height: 40, text: 0.94 },
  ];

  it.each(STEPS)(
    "is a pill of the bars' $height px in a frame $width px wide, its face inside it",
    async ({ width, height, text }) => {
      await page.viewport(width, 800);
      const [value, setValue] = createSignal("ana");
      render(() => (
        <div class="@container/frame" style={{ width: `${width}px` }}>
          <div class="chrome-scope">
            <PeoplePicker
              label="Whose tasks"
              choices={[EVERYONE, { ...ANA, count: 1 }]}
              value={value()}
              onChange={setValue}
            />
            <FilterSelect aria-label="Sort" />
          </div>
        </div>
      ));
      const button = screen.getByRole("combobox", { name: /^Whose tasks: / });
      const box = button.getBoundingClientRect();
      const drawn = getComputedStyle(button);
      expect(box.height).toBe(height);
      expect(Number.parseFloat(drawn.borderTopLeftRadius)).toBe(height / 2);
      expect(Number.parseFloat(drawn.fontSize)).toBeCloseTo(text * 16, 1);
      const beside = getComputedStyle(screen.getByRole("combobox", { name: "Sort" }));
      expect([drawn.borderTopColor, drawn.backgroundColor]).toEqual([
        beside.borderTopColor,
        beside.backgroundColor,
      ]);
      const face = button.querySelector("[data-blank-avatar]")!.getBoundingClientRect();
      expect([face.width, face.height]).toEqual([20, 20]);
      expect(face.top - box.top).toBeGreaterThanOrEqual(4);
      expect(box.bottom - face.bottom).toBeGreaterThanOrEqual(4);
    },
  );

  it("takes a thumb 8px above and below it on a phone, short of the button under it", async () => {
    await page.viewport(390, 844);
    render(() => (
      <div style={{ padding: "40px 0" }}>
        <PeoplePicker label="Whose tasks" choices={[EVERYONE]} value="all" onChange={() => {}} />
      </div>
    ));
    const button = screen.getByRole("combobox", { name: /^Whose tasks: / });
    const box = button.getBoundingClientRect();
    const hit = (y: number) => document.elementFromPoint(box.left + box.width / 2, y);
    expect([hit(box.top - 8), hit(box.bottom + 8)]).toEqual([button, button]);
    expect(hit(box.bottom + 11)).not.toBe(button);
  });

  it.each(
    [390, 1280].flatMap((width) =>
      (["light", "dark"] as const).flatMap((theme) =>
        (["Everyone", "Mine"] as const).map((whose) => [width, theme, whose] as const),
      ),
    ),
  )("is pictured beside Add task, %ipx, %s, on %s", async (width, theme, whose) => {
    await page.viewport(width, 500);
    document.documentElement.dataset.theme = theme;
    const server = createChecklistServer([
      taskRow({ dueAt: "2020-01-01", assigneeHostIds: ["whost_ana"] }),
    ]);
    server.state.hosts = [seat("Ana"), seat("Sam")];
    server.state.viewerHostId = "whost_ana";
    authFetch.mockImplementation(server.authFetch);
    render(() => (
      <div class="p-4">
        <PanelShell>
          <ChecklistView weddingId={WEDDING} canEdit />
        </PanelShell>
      </div>
    ));
    const button = await screen.findByRole("combobox", { name: /^Whose tasks: / });
    if (whose === "Mine") {
      await userEvent.click(button);
      await userEvent.click(within(await list()).getByRole("option", { name: /^Mine/ }));
      await noList();
    }
    expectReadable(button);
    expect(button).toHaveAccessibleName(`Whose tasks: ${whose}, 1 to do`);
    await settle();
    await pictureViewport(
      `../../../../e2e-artifacts/cire-host/checklist/filter-${whose.toLowerCase()}-${width}-${theme}.png`,
    );
  });
});

describe("the people picker on the Checklist, pictured", () => {
  const cases = [390, 1280, 1920].flatMap((width) =>
    (["light", "dark"] as const).flatMap((theme) =>
      [3, 20].map((people) => [width, theme, people] as const),
    ),
  );

  it.each(cases)("%ipx, %s, with %i people", async (width, theme, people) => {
    await page.viewport(width, 900);
    document.documentElement.dataset.theme = theme;
    const names = CROWD.slice(0, people).map((choice) => choice.label);
    const server = createChecklistServer([
      taskRow({
        dueAt: "2020-01-01",
        assigneeHostIds: names.slice(0, 5).map((name) => `whost_${name.toLowerCase()}`),
      }),
    ]);
    server.state.hosts = names.map((name) => seat(name));
    server.state.viewerHostId = "whost_ana okafor";
    authFetch.mockImplementation(server.authFetch);
    render(() => (
      <PanelShell width={() => Math.min(width, 1600)}>
        <ChecklistView weddingId={WEDDING} canEdit />
      </PanelShell>
    ));
    await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
    for (const label of ["Who", "Whose tasks"]) {
      const button = await screen.findByRole("combobox", { name: new RegExp(`^${label}: `) });
      await userEvent.click(button);
      expectReadable(await list());
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await settle();
      await pictureViewport(
        `../../../../e2e-artifacts/cire-host/checklist/people-${label === "Who" ? "assign" : "filter"}-${people}-${width}-${theme}.png`,
      );
      await userEvent.keyboard("{Escape}");
      await noList();
    }
  });
});

describe("a phone unfolded with a picker open", () => {
  it.each([3, 11])("keeps the list of %i people open, beside its button", async (people) => {
    await page.viewport(390, 844);
    const names = CROWD.slice(0, people).map((choice) => choice.label);
    const server = createChecklistServer([taskRow({ dueAt: "2020-01-01" })]);
    server.state.hosts = names.map((name) => seat(name));
    authFetch.mockImplementation(server.authFetch);
    render(() => (
      <PanelShell>
        <ChecklistView weddingId={WEDDING} canEdit />
      </PanelShell>
    ));
    await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
    const who = () => screen.getByRole("combobox", { name: /^Who: / });
    await waitFor(who);
    await userEvent.click(who());
    await list();
    await settle();
    await page.viewport(951, 700);
    await waitFor(() => {
      expect(screen.getByRole("complementary").contains(who())).toBe(true);
    });
    await settle();
    await waitFor(async () => {
      const box = (await list()).getBoundingClientRect();
      const button = who().getBoundingClientRect();
      expect(box.height).toBeGreaterThan(100);
      expect(Math.abs(box.left - button.left)).toBeLessThan(12);
    });
    expect(document.activeElement).not.toBe(document.body);
    await userEvent.keyboard("{Escape}");
    await noList();
    expect(document.activeElement).toBe(who());
  });
});

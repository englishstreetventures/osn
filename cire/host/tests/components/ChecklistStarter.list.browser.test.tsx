import { resetToasts } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetStarterPreview, hasStarterPreview } from "../../src/lib/starter-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { createChecklistServer, taskRow, WEDDING } from "../test-support/checklist-server";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const LIST = "/tasks/templates/starter";
const COUNTS_FROM = "2099-06-19";
const ITEMS = Array.from({ length: 20 }, (_, i) => ({
  key: `item-${i}`,
  title: `Planning task ${i + 1}`,
  timeframeBucket: ["12m", "9m", "6m", "3m"][i % 4]!,
  dueAt: "2099-03-01",
  state: "new",
}));
const list = () =>
  Response.json({ preview: { templateId: "starter", countsFrom: COUNTS_FROM, items: ITEMS } });

let answerList: () => Response | Promise<Response>;

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  __resetStarterPreview();
  server = createChecklistServer([taskRow({ title: "Book the band" })]);
  answerList = list;
  server.answer(({ method, path }) => {
    if (path !== LIST) return undefined;
    if (method === "GET") return answerList();
    return Response.json({ added: ITEMS.length, tasks: server.state.tasks });
  });
});

afterEach(() => {
  resetToasts();
  cleanup();
  delete document.documentElement.dataset.theme;
});

function held() {
  let answer!: (response: Response) => void;
  const waiting = new Promise<Response>((done) => (answer = done));
  answerList = () => waiting;
  return answer;
}

async function show(width = 1280, height = 800, canEdit = true) {
  await page.viewport(width, height);
  render(() => (
    <PanelShell>
      <ChecklistView weddingId={WEDDING} canEdit={canEdit} canManage={canEdit} />
    </PanelShell>
  ));
  await settle();
}

const form = () => screen.findByRole("form", { name: "Add a task" });
const link = () => screen.getByRole("button", { name: "Start from a list" });
const dialog = () => screen.queryByRole("dialog", { name: "Start from a list" });
const reads = () => server.sent.filter(({ method, path }) => method === "GET" && path === LIST);
const writes = () => server.sent.filter(({ method }) => method !== "GET");

async function openForm() {
  await userEvent.click(await screen.findByRole("button", { name: "Add task", expanded: false }));
  return form();
}

describe("where the list is offered", () => {
  it("is under the Add task form's button, and nowhere else on the page", async () => {
    await show();
    await screen.findByRole("button", { name: "Book the band" });
    expect(screen.queryByRole("button", { name: /starter|start from/i })).toBeNull();
    const add = within(await openForm()).getByRole("button", { name: "Add task" });
    expect((await form()).contains(link())).toBe(true);
    expect(link().getBoundingClientRect().top).toBeGreaterThanOrEqual(
      add.getBoundingClientRect().bottom,
    );
  });

  it("is named on an empty checklist, which has no card of its own for it", async () => {
    server.state.tasks = [];
    await show();
    expect(
      await screen.findByText(
        "Press Add task to add one with a date or a rough time, or to start from a list.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/suggested checklist/)).toBeNull();
    await openForm();
    await userEvent.click(link());
    await waitFor(() => expect(dialog()).not.toBeNull());
  });
});

describe("the dialog", () => {
  it.each([
    [390, 844],
    [1280, 800],
    [1280, 1000],
  ])(
    "opens at the height it keeps, with the list held back 400ms, at %ix%i",
    async (width, height) => {
      const answer = held();
      await show(width, height);
      await openForm();
      await userEvent.click(link());
      const heights: number[] = [];
      let sampling = true;
      const look = () => {
        if (!sampling) return;
        const open = document.querySelector<HTMLDialogElement>("dialog[open]");
        if (open) heights.push(open.offsetHeight);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      setTimeout(() => answer(list()), 400);
      expect(await screen.findByRole("button", { name: "Opening…" })).toBeTruthy();
      expect(dialog()).toBeNull();
      await waitFor(() => expect(dialog()).not.toBeNull());
      await settle();
      sampling = false;
      expect(heights.length).toBeGreaterThan(1);
      expect(new Set(heights).size, `heights: ${heights.join()}`).toBe(1);
      expect(within(dialog()!).getAllByRole("checkbox")).toHaveLength(ITEMS.length);
    },
  );

  it("is read as the form opens, once, and opens at once on a press after that", async () => {
    await show();
    await openForm();
    await waitFor(() => expect(reads()).toHaveLength(1));
    await settle();
    link().click();
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(reads()).toHaveLength(1);
  });

  it("does not send the form it is opened from, whose words it leaves alone", async () => {
    await show();
    await userEvent.fill(within(await openForm()).getByLabelText("Task"), "Hire the marquee");
    await userEvent.click(link());
    await waitFor(() => expect(dialog()).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog()).toBeNull());
    expect(writes()).toEqual([]);
    expect(within(await form()).getByLabelText<HTMLInputElement>("Task").value).toBe(
      "Hire the marquee",
    );
    expect(document.activeElement).toBe(link());
  });

  it("gives the focus back to the link once its tasks are added", async () => {
    await show();
    await openForm();
    await userEvent.click(link());
    await userEvent.click(await screen.findByRole("button", { name: `Add ${ITEMS.length} tasks` }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(writes().map(({ method, path }) => `${method} ${path}`)).toEqual([`POST ${LIST}`]);
    await waitFor(() => expect(document.activeElement).toBe(link()));
  });

  it("stays open as the page turns from two columns to one, and gives the focus back after", async () => {
    await show(1280);
    await openForm();
    await userEvent.click(link());
    await waitFor(() => expect(dialog()).not.toBeNull());
    await page.viewport(390, 844);
    await settle();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(dialog()).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(link()));
  });
});

describe("a list that does not come", () => {
  it("says so under the link, and reads again on the next press", async () => {
    answerList = () => Response.json({}, { status: 500 });
    await show();
    await openForm();
    await waitFor(() => expect(reads()).toHaveLength(1));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(link());
    const said = await screen.findByRole("alert");
    expect(said.textContent).toBe("Couldn't load the list. Try again in a moment.");
    expect(said.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      link().getBoundingClientRect().bottom,
    );
    expect(dialog()).toBeNull();
    answerList = list;
    await userEvent.click(link());
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens nothing over the page once the form is closed", async () => {
    const answer = held();
    await show();
    await openForm();
    await userEvent.click(link());
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    answer(list());
    await waitFor(() => expect(hasStarterPreview(WEDDING)).toBe(true));
    await settle();
    expect(dialog()).toBeNull();
    await openForm();
    expect(link()).toBeTruthy();
  });
});

it.each(
  [390, 1280, 1920].flatMap((width) =>
    (["light", "dark"] as const).map((theme) => [width, theme] as const),
  ),
)("is pictured from the link to the list, %ipx, %s", async (width, theme) => {
  document.documentElement.dataset.theme = theme;
  await show(width, width === 390 ? 844 : 900);
  const dir = "../../../../e2e-artifacts/cire-host/checklist";
  await openForm();
  await settle();
  await pictureViewport(`${dir}/add-task-${width}-${theme}.png`);
  await userEvent.click(link());
  await waitFor(() => expect(dialog()).not.toBeNull());
  await settle();
  await pictureViewport(`${dir}/start-from-a-list-${width}-${theme}.png`);
});

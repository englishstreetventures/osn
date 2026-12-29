import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { createChecklistServer, seat, taskRow, WEDDING } from "../test-support/checklist-server";
import { DateField, turnsOf, WhoField } from "../test-support/labelled-fields";
import { expectReadable } from "../test-support/painted";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";

beforeEach(async () => {
  for (const reset of [
    __resetEventsCache,
    __resetHostsCache,
    __resetSettingsCache,
    __resetTasksCache,
  ])
    reset();
  await page.viewport(1280, 800);
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
});

const FIELDS = [
  { field: "date", label: "Due", Draw: DateField, button: () => screen.getByRole("button") },
  { field: "people", label: "Who", Draw: WhoField, button: () => screen.getByRole("combobox") },
] as const;

describe.each(FIELDS)("a press on the label of a $field field", ({ label, Draw, button }) => {
  it("opens it once, and a second press closes it and leaves it shut", async () => {
    render(() => <Draw />);
    const turns = turnsOf(button());
    await userEvent.click(screen.getByText(label));
    await settle();
    expect(turns()).toEqual(["true"]);
    await userEvent.click(screen.getByText(label));
    await settle();
    expect(turns()).toEqual(["true", "false"]);
    expect(document.activeElement).toBe(button());
  });

  it("closes it when it was opened from the button", async () => {
    render(() => <Draw />);
    const turns = turnsOf(button());
    await userEvent.click(button());
    await settle();
    await userEvent.click(screen.getByText(label));
    await settle();
    expect(turns()).toEqual(["true", "false"]);
  });

  it("still closes on a press elsewhere, and on Escape", async () => {
    render(() => (
      <>
        <Draw />
        <p style={{ "margin-top": "600px" }}>Elsewhere</p>
      </>
    ));
    const turns = turnsOf(button());
    await userEvent.click(screen.getByText(label));
    await userEvent.click(screen.getByText("Elsewhere"));
    await userEvent.click(screen.getByText(label));
    await userEvent.keyboard("{Escape}");
    await settle();
    expect(turns()).toEqual(["true", "false", "true", "false"]);
  });
});

describe("what is wrong with a date, and its hint", () => {
  it("are read with the button, the reason first, and turn its edge", async () => {
    const [errors, setErrors] = createSignal<readonly string[]>([]);
    render(() => <DateField hint="Counts to the day." errors={errors()} />);
    const button = screen.getByRole("button");
    const described = () =>
      button
        .getAttribute("aria-describedby")!
        .split(" ")
        .map((id) => document.getElementById(id)!.textContent);
    expect(described()).toEqual(["Counts to the day."]);
    expect(button.getAttribute("aria-invalid")).toBeNull();
    const edge = getComputedStyle(button).borderTopColor;
    setErrors(["That day has gone."]);
    await waitFor(() => expect(button.getAttribute("aria-invalid")).toBe("true"));
    expect(described()).toEqual(["That day has gone.", "Counts to the day."]);
    expect(getComputedStyle(button).borderTopColor).not.toBe(edge);
  });
});

describe("Who, while the co-hosts are on their way", () => {
  it("opens nothing from its label, and opens from it once they are in", async () => {
    const server = createChecklistServer([taskRow({ dueAt: "2020-01-01" })]);
    server.state.hosts = [seat("Ana")];
    let answer!: () => void;
    const held = new Promise<void>((done) => (answer = done));
    server.answer((request) =>
      request.path.endsWith("/hosts")
        ? held.then(() => Response.json({ hosts: server.state.hosts }))
        : undefined,
    );
    authFetch.mockImplementation(server.authFetch);
    render(() => <ChecklistView weddingId={WEDDING} canEdit />);
    await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
    await screen.findByText("Finding your co-hosts…");
    await userEvent.click(screen.getByText("Who"));
    await settle();
    expect(screen.queryByRole("listbox")).toBeNull();
    answer();
    await screen.findByRole("combobox", { name: "Who: Nobody yet" });
    await userEvent.click(screen.getByText("Who"));
    expect(await screen.findByRole("option", { name: /^Ana/ })).toBeTruthy();
  });
});

describe("the fields, pictured", () => {
  const SHOTS = "../../../../e2e-artifacts/cire-host/checklist";
  const LOOKS = [390, 1280].flatMap((width) =>
    (["light", "dark"] as const).map((theme) => [width, theme] as const),
  );

  it.each(LOOKS)("a date empty, filled and refused, at %ipx, %s", async (width, theme) => {
    await page.viewport(width, 420);
    document.documentElement.dataset.theme = theme;
    render(() => (
      <div class="bg-bg p-4">
        <div
          class="border-border bg-surface flex max-w-sm flex-col gap-5 rounded-lg border p-4"
          data-testid="card"
        >
          <DateField />
          <DateField value="2027-09-22" />
          <DateField value="2020-09-22" hint="Counts to the day." errors={["That day has gone."]} />
        </div>
      </div>
    ));
    expectReadable(screen.getByTestId("card"));
    const edges = screen
      .getAllByRole("button")
      .map((button) => getComputedStyle(button).borderTopColor);
    expect(edges[1]).toBe(edges[0]);
    expect(edges[2]).not.toBe(edges[0]);
    await settle();
    await pictureViewport(`${SHOTS}/date-field-${width}-${theme}.png`);
  });

  it.each(LOOKS.flatMap(([width, theme]) => [0, 5].map((held) => [width, theme, held] as const)))(
    "who holds a task, at %ipx, %s, with %i people",
    async (width, theme, held) => {
      await page.viewport(width, 844);
      document.documentElement.dataset.theme = theme;
      const names = ["Ana", "Sam", "Priya", "Jo", "Tom"];
      const server = createChecklistServer([
        taskRow({
          dueAt: "2020-01-01",
          assigneeHostIds: names.slice(0, held).map((name) => seat(name).hostId),
        }),
      ]);
      server.state.hosts = names.map((name) => seat(name));
      authFetch.mockImplementation(server.authFetch);
      render(() => (
        <PanelShell>
          <ChecklistView weddingId={WEDDING} canEdit />
        </PanelShell>
      ));
      await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
      const who = await screen.findByRole("combobox", { name: /^Who: / });
      expect(who.getBoundingClientRect().height).toBe(34);
      expect(who.querySelectorAll("[data-face]")).toHaveLength(Math.min(held, 3));
      expect(who.scrollWidth).toBeLessThanOrEqual(who.clientWidth);
      expectReadable(who);
      who.scrollIntoView({ block: "center", behavior: "instant" });
      await settle();
      await pictureViewport(`${SHOTS}/who-${held}-${width}-${theme}.png`);
    },
  );
});

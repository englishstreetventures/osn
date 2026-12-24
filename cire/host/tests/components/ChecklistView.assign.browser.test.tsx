import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache, type HostSeat } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import {
  __resetTasksCache,
  readTaskList,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";

const row = (over: Partial<TaskRow>): TaskRow => ({
  id: "tsk_1",
  weddingId: "wed_1",
  title: "Book venue",
  notes: null,
  timeframeBucket: "day_of",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  ...over,
});

const photo = (name: string) => `https://photos.example/${name}.png`;
const seat = (key: string, role: HostSeat["role"], more: Partial<HostSeat> = {}): HostSeat => ({
  hostId: `whost_${key}`,
  osnProfileId: `usr_${key}`,
  handle: key,
  role,
  ...more,
});

const ME = seat("ana", "owner", { displayName: "Ana Okafor", avatarUrl: photo("ana") });
const SEATS: HostSeat[] = [
  ME,
  seat("ben", "owner", { displayName: "Ben Okafor", avatarUrl: photo("ben") }),
  seat("maximiliana", "helper", { displayName: "Maximiliana Featherstonehaugh-Okonkwo" }),
  seat("jo", "editor"),
  seat("priya", "viewer", { displayName: "Priya Raman", avatarUrl: photo("priya") }),
  seat("tom", "helper", { displayName: "Tom Ellis" }),
  seat("lea", "viewer", { displayName: "Léa Martin", avatarUrl: photo("lea") }),
  seat("sam", "editor", { displayName: "Sam Lee" }),
];
const id = (key: string) => `whost_${key}`;
const CROWD = ["uma", "vic", "wes", "xia", "yan", "zoe", "abe"].map((key) => seat(key, "viewer"));

const TASKS = [
  row({ id: "a", title: "Confirm the string quartet's arrival time", sortOrder: 0 }),
  row({
    id: "b",
    title: "Collect the corsages and buttonholes from the florist on the high street",
    assigneeHostIds: [id("ben")],
    sortOrder: 1,
  }),
  row({
    id: "c",
    title: "Hand the rings to the best man",
    assigneeHostIds: [id("jo"), id("ana")],
    sortOrder: 2,
  }),
  row({
    id: "d",
    title: "Set up the welcome table",
    assigneeHostIds: [id("priya"), id("maximiliana"), id("ana"), id("tom"), id("lea")],
    sortOrder: 3,
  }),
  row({ id: "e", title: "Pack the emergency kit", status: "done", completedAt: 2, sortOrder: 4 }),
  row({
    id: "f",
    title: "Print the order of service",
    status: "done",
    completedAt: 2,
    assigneeHostIds: [id("sam")],
    sortOrder: 5,
  }),
];

const CROWDED = row({
  id: "g",
  title: "Greet every guest at the ceremony door",
  assigneeHostIds: [...SEATS, ...CROWD].map((s) => s.hostId),
  sortOrder: 6,
});

const VIEWPORTS = [
  { name: "390", width: 390, height: 1280 },
  { name: "1280", width: 1280, height: 800 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `__screenshots__/ChecklistView.assign.browser.test.tsx/${name}.png`;

const contains = (outer: DOMRect, inner: DOMRect) =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

function answering(seats: HostSeat[]) {
  authFetch.mockImplementation(async (url: string) =>
    url.endsWith("/hosts")
      ? json({ hosts: seats, total: seats.length, peopleLimit: null })
      : new Response("{}", { status: 500 }),
  );
}

const seedTasks = (tasks: TaskRow[]) =>
  setCachedTasks("wed_1", readTaskList("wed_1", { tasks, viewerHostId: ME.hostId }));

const rowOf = (title: string) => screen.getByRole("button", { name: title }).closest("li")!;

async function photosSettled() {
  await Promise.all(
    [...document.querySelectorAll("img")].map((img) =>
      img.complete
        ? undefined
        : new Promise((done) => {
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
          }),
    ),
  );
  await waitFor(() =>
    expect([...document.querySelectorAll("img")].every((img) => img.complete)).toBe(true),
  );
}

function alphaOf(colour: string): number {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data[3]! / 255;
}

const topAt = (x: number, y: number) => document.elementFromPoint(x, y);

function textBox(el: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

function expectCountWhole(count: Element): DOMRect {
  const figures = textBox(count);
  expect(
    contains(count.getBoundingClientRect(), figures),
    `"${count.textContent}" inside its disc`,
  ).toBe(true);
  return figures;
}

beforeEach(async () => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  authFetch.mockReset();
  answering(SEATS);
  await commands.servePhotos();
});

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("the holders on each row, painted", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const role of ["editor", "viewer"] as const) {
        it(`keeps every row's stack inside it — ${viewport.name}px, ${theme}, as ${role === "editor" ? "an editor" : "a viewer"}`, async () => {
          await page.viewport(viewport.width, viewport.height);
          document.documentElement.dataset.theme = theme;
          answering([...SEATS, ...CROWD]);
          seedTasks([...TASKS, CROWDED]);
          render(() => (
            <div style={{ padding: "16px" }}>
              <ChecklistView weddingId="wed_1" canEdit={role === "editor"} />
            </div>
          ));
          await screen.findByTestId("tasks-undated");
          await userEvent.click(screen.getByRole("button", { name: /^Done/ }));
          await Promise.all(document.getAnimations().map((a) => a.finished));
          await waitFor(() =>
            expect(
              within(rowOf("Set up the welcome table")).getByText(/^Held by /),
            ).toHaveTextContent(
              "Held by Ana Okafor, Priya Raman, Maximiliana Featherstonehaugh-Okonkwo, Tom Ellis and Léa Martin",
            ),
          );
          await photosSettled();

          const rows = document.querySelectorAll('[data-testid^="tasks-"] > li');
          expect(rows).toHaveLength(TASKS.length + 1);
          for (const li of rows) {
            const box = li.getBoundingClientRect();
            for (const part of li.querySelectorAll(
              "button, input, [data-holder], [data-more], [role=img]",
            )) {
              expect(
                contains(box, part.getBoundingClientRect()),
                `${part.getAttribute("aria-label") ?? part.getAttribute("data-holder") ?? part.textContent} inside its row`,
              ).toBe(true);
            }
          }
          const welcome = rowOf("Set up the welcome table");
          expect(
            [...welcome.querySelectorAll("[data-holder]")].map((f) =>
              f.getAttribute("data-holder"),
            ),
          ).toEqual([id("ana"), id("priya"), id("maximiliana")]);
          expect(welcome.querySelector("[data-more]")?.textContent).toBe("+2");
          const faces = [...welcome.querySelectorAll("[data-holder]")].map((f) =>
            f.getBoundingClientRect(),
          );
          expect(faces[1]!.left).toBeLessThan(faces[0]!.right);
          const middle = (box: DOMRect) => box.top + box.height / 2;
          expect(topAt(faces[1]!.left + 2, middle(faces[1]!))?.closest("[data-holder]")).toBe(
            welcome.querySelector(`[data-holder="${id("priya")}"]`),
          );
          const more = welcome.querySelector("[data-more]")!.getBoundingClientRect();
          expect(more.left).toBeLessThan(faces[2]!.right);
          expect(topAt(more.left + 2, middle(more))?.closest("[data-more]")).not.toBeNull();
          const figures = expectCountWhole(welcome.querySelector("[data-more]")!);
          const crowded = rowOf(CROWDED.title);
          expect(crowded.querySelector("[data-more]")?.textContent).toBe("+12");
          expectCountWhole(crowded.querySelector("[data-more]")!);
          const shape = {
            disc: Math.abs(more.width - more.height) < 0.5,
            centred: Math.abs(figures.left - more.left - (more.right - figures.right)) < 0.5,
          };
          expect(shape).toEqual({ disc: true, centred: true });
          expect(
            within(rowOf("Confirm the string quartet's arrival time")).queryAllByRole("img", {
              name: "Nobody assigned yet",
            }),
          ).toHaveLength(1);
          expect(within(rowOf("Pack the emergency kit")).queryAllByRole("img")).toHaveLength(0);
          const blank = welcome.querySelector<SVGElement>(
            `[data-holder="${id("maximiliana")}"] [data-blank-avatar]`,
          );
          expect(blank).not.toBeNull();
          const blankStyle = getComputedStyle(blank!);
          expect(alphaOf(blankStyle.backgroundColor)).toBe(1);
          expect(blankStyle.backgroundImage.startsWith("linear-gradient(")).toBe(true);
          const photoFace = welcome.querySelector<HTMLImageElement>(
            `[data-holder="${id("ana")}"] img`,
          )!;
          expect(photoFace.naturalWidth).toBeGreaterThan(0);

          await page.screenshot({ path: shot(`rows-${role}-${viewport.name}-${theme}`) });
        });
      }
    }
  }
});

import { cleanup, render } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("../../src/lib/realtime", () => ({
  weddingTopicUrl: () => null,
  reportRealtimeFallback: () => {},
}));

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetRunSheetCache, type RunSheet } from "../../src/lib/run-sheet-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { seat, taskRow } from "../test-support/checklist-server";
import { resetViewCaches } from "../test-support/view-caches";

const HOLDERS = [
  seat("Sam", { displayName: "Sam Lee" }),
  seat("Priya", { displayName: "Priya Raman" }),
  seat("Tom", { displayName: "Tom Ellis" }),
  seat("Lea", { displayName: "Léa Martin" }),
  seat("Jo", { displayName: undefined }),
];
const HELD = HOLDERS.map((holder) => holder.hostId);

const SHEET: RunSheet = {
  scope: "own",
  viewerHostId: HELD[0]!,
  items: [
    {
      kind: "task",
      id: "tsk_1",
      title: "Meet the string quartet",
      notes: null,
      status: "open",
      runAt: "2099-06-20T13:30:00+10:00",
      runTimezone: "Australia/Sydney",
      eventId: null,
      runOffsetMinutes: null,
      anchored: false,
      eventRemoved: false,
      assigneeHostIds: HELD,
    },
  ],
  people: HOLDERS.map(({ hostId, handle, displayName }) => ({ hostId, handle, displayName })),
};

function serve(role: "owner" | "helper") {
  const answers: Record<string, unknown> = {
    "/session": { signedIn: true, osnProfileId: "usr_sam", expiresAt: "2099-01-01T00:00:00Z" },
    "/weddings": {
      weddings: [
        { id: "wed_1", slug: "rosa-and-viktor", displayName: "Rosa & Viktor", role, tier: "gold" },
      ],
    },
    "/run-sheet": SHEET,
    "/tasks": {
      tasks: [taskRow({ title: "Meet the string quartet", assigneeHostIds: HELD })],
      viewerHostId: HELD[0],
    },
    "/hosts": { hosts: HOLDERS, total: HOLDERS.length, peopleLimit: null },
    "/events": [],
  };
  const network = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : String(input),
      location.href,
    );
    if (!pathname.startsWith("/api/")) return network(input, init);
    const path = Object.keys(answers).find((end) => pathname.endsWith(end));
    return Response.json(path ? answers[path] : {});
  });
}

function open(hash: string) {
  history.replaceState(null, "", hash);
  render(() => (
    <div class="@container/frame">
      <OrganiserApp />
    </div>
  ));
}

const drawn = async (selector: string) => {
  await expect.poll(() => document.querySelector(selector), { timeout: 10_000 }).not.toBeNull();
  return document.querySelector<HTMLElement>(selector)!;
};
const panels = () =>
  [...document.querySelectorAll("[data-tip-panel]")].map((panel) => panel.textContent);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  __resetHostsCache();
  __resetRunSheetCache();
  __resetTasksCache();
  __resetWeddingScope();
  resetViewCaches();
  localStorage.clear();
  history.replaceState(null, "", window.location.pathname + window.location.search);
});

for (const [where, role, hash, seatOnly] of [
  ["an owner's Checklist, in the shell", "owner", "#/w/wed_1/checklist", false],
  ["a helper's run sheet, on their own seat", "helper", "#/w/wed_1/run-sheet", true],
] as const) {
  it(`shows a face's name in the page's one panel under the pointer: ${where}`, async () => {
    serve(role);
    open(hash);
    const face = await drawn(`[data-face="${HELD[1]}"][data-tip]`);
    expect(document.querySelector('[data-testid="run-sheet-seat"]') !== null).toBe(seatOnly);

    await userEvent.hover(face);
    await expect.poll(panels).toEqual(["Priya Raman"]);
    await userEvent.hover(document.querySelector("[data-more]")!);
    await expect.poll(panels).toEqual(["Léa Martin, @jo"]);
    await userEvent.unhover(document.querySelector("[data-more]")!);
    await expect.poll(panels).toEqual([]);
  });
}

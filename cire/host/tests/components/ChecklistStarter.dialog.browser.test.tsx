import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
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

import ChecklistStarter from "../../src/components/ChecklistStarter";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetStarterPreview } from "../../src/lib/starter-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { pictureEach, pictureViewport, settle } from "../test-support/picture-each";
import { resetViewCaches } from "../test-support/view-caches";

const ITEMS = [
  ["agree-budget", "Agree on an overall budget", "12m", "2098-06-19"],
  ["book-venues", "Visit and book your venues", "12m", "2098-06-19"],
  ["send-invitations", "Send your invitations", "3m", "2099-03-21"],
  ["confirm-numbers", "Confirm final guest numbers with suppliers", "1m", "2099-05-20"],
] as const;

const LATE_ITEMS = [
  ["agree-budget", "Agree on an overall budget", "12m", "2020-03-20"],
  ["book-venues", "Visit and book your venues", "12m", "2020-03-20"],
  ["book-key-suppliers", "Book the suppliers you most want", "9m", "2020-06-23", "removed"],
  [
    "guest-travel-stay",
    "Look into travel and places to stay for guests coming from afar",
    "9m",
    "2020-06-23",
  ],
  ["send-invitations", "Send your invitations", "3m", "2099-03-21"],
  ["confirm-numbers", "Confirm final guest numbers with suppliers", "1m", "2099-05-20"],
  ["confirm-timings", "Confirm timings with every supplier", "2w", "2099-06-05", "removed"],
] as const;

const BEFORE_ITEMS = [
  ["agree-budget", "Agree on an overall budget", "12m", "2098-09-20"],
  ["book-venues", "Visit and book your venues", "12m", "2098-09-20"],
  ["book-key-suppliers", "Book the suppliers you most want", "9m", "2098-12-24", "removed"],
  [
    "guest-travel-stay",
    "Look into travel and places to stay for guests coming from afar",
    "9m",
    "2098-12-24",
  ],
  ["send-invitations", "Send your invitations", "3m", "2099-06-22"],
  ["confirm-numbers", "Confirm final guest numbers with suppliers", "1m", "2099-08-21"],
  ["confirm-timings", "Confirm timings with every supplier", "2w", "2099-09-06", "removed"],
] as const;

async function openStarter(
  countsFrom: string | null,
  weddingMonth: string | null,
  offered: Offered = ITEMS,
) {
  routeFetch(authFetch, { settings: { wedding: { weddingMonth, weddingDate: null } } });
  answerStarter(countsFrom, offered);
  await page.viewport(1280, 800);
  renderOrganiserPage({ module: "checklist", sub: "" });
  await userEvent.click(
    await screen.findByRole("button", { name: "Preview the starter checklist" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Starter checklist" });
  await within(dialog).findByRole("checkbox", { name: /Send your invitations/ });
  return dialog;
}

type Offered = readonly (readonly [string, string, string, string, "removed"?])[];

function answerStarter(countsFrom: string | null, offered: Offered) {
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown) => {
    if (!String(input).endsWith("/tasks/templates/starter")) return routed(input);
    return starterAnswer(countsFrom, offered);
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function starterAnswer(countsFrom: string | null, offered: Offered) {
  const items = offered.map(([key, title, timeframeBucket, dueAt, state = "new"]) => ({
    key,
    title,
    timeframeBucket,
    dueAt: countsFrom && dueAt,
    state,
  }));
  return json({
    preview: { templateId: "starter", countsFrom, weddingDate: countsFrom, items },
  });
}

beforeEach(() => {
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  __resetEventsCache();
  __resetStarterPreview();
  __resetTasksCache();
  __resetVendorsCache();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
});

for (const [name, countsFrom, month, dates, says] of [
  ["counting", "2099-06-19", "2099-06", 4, /from the first event in or after your wedding month\./],
  [
    "counting-from-an-event",
    "2099-06-19",
    null,
    4,
    /from your first event\. Set your wedding month in Settings/,
  ],
  ["nothing-to-count-from", null, null, 0, /from the first event in or after your wedding month\./],
] as const) {
  it(`says what its dates count from inside the screen, on a phone and a computer: ${name}`, async () => {
    const dialog = await openStarter(countsFrom, month);
    expect(within(dialog).getByText(/^Due dates count back/).textContent).toMatch(says);
    expect(within(dialog).queryAllByText(/^due 20/)).toHaveLength(dates);
    expect(within(dialog).queryAllByText(/^Set your wedding month in Settings/)).toHaveLength(
      countsFrom === null ? 1 : 0,
    );
    for (const width of [390, 1280]) {
      await page.viewport(width, 844);
      const at = dialog.getBoundingClientRect();
      expect(at.left, `${width}px left`).toBeGreaterThanOrEqual(0);
      expect(at.right, `${width}px right`).toBeLessThanOrEqual(width);
      expect(at.bottom, `${width}px bottom`).toBeLessThanOrEqual(844);
      expect(dialog.scrollWidth, `${width}px cut`).toBeLessThanOrEqual(dialog.clientWidth);
    }
    await pictureEach(`starter-${name}`, {
      dir: "../../../../test-artifacts/wedding-month",
      setTheme: (theme) => {
        document.documentElement.dataset.theme = theme;
      },
    });
  });
}

it("leads with the tasks whose date has passed, inside the screen at every width", async () => {
  const dialog = await openStarter("2099-06-19", "2099-06", LATE_ITEMS);
  const first = within(dialog).getAllByRole("heading", { level: 3 })[0]!;
  expect(first.textContent).toBe("Check these first");
  expect(within(first.closest("section")!).getAllByRole("checkbox")).toHaveLength(4);
  for (const width of [320, 390, 768, 1024, 1280]) {
    await page.viewport(width, 844);
    const at = dialog.getBoundingClientRect();
    expect(at.left, `${width}px left`).toBeGreaterThanOrEqual(0);
    expect(at.right, `${width}px right`).toBeLessThanOrEqual(width);
    for (const box of [dialog, dialog.querySelector("[aria-busy]")!]) {
      expect(box.scrollWidth, `${width}px cut`).toBeLessThanOrEqual(box.clientWidth);
    }
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await settle();
      await pictureViewport(`../../../../test-artifacts/late-starter/late-${width}-${theme}.png`);
    }
  }
});

it("says the dates are new above the buttons, all in sight in every window, when the wedding has moved", async () => {
  const dialog = await openStarter("2099-09-20", null, BEFORE_ITEMS);
  await page.viewport(390, 844);
  await settle();
  await pictureViewport("../../../../test-artifacts/late-starter/moved-before-390-light.png");
  answerStarter("2099-06-19", LATE_ITEMS);
  await userEvent.click(within(dialog).getByRole("button", { name: "Add 5 tasks" }));
  const notice = await within(dialog).findByRole("alert");
  expect(notice.textContent).toContain(
    "The wedding date has changed, so these dates are new. Check them, then add.",
  );
  const add = within(dialog).getByRole("button", { name: "Add 2 tasks" });
  const list = dialog.querySelector("[aria-busy]")!;
  for (const [width, height] of [
    [320, 844],
    [390, 844],
    [1280, 844],
    [667, 375],
    [568, 320],
  ] as const) {
    const size = `${width}x${height}`;
    await page.viewport(width, height);
    const at = dialog.getBoundingClientRect();
    expect(at.left, `${size} left`).toBeGreaterThanOrEqual(0);
    expect(at.right, `${size} right`).toBeLessThanOrEqual(width);
    expect(dialog.scrollWidth, `${size} cut`).toBeLessThanOrEqual(dialog.clientWidth);
    const says = notice.getBoundingClientRect();
    const press = add.getBoundingClientRect();
    expect(says.top, `${size} notice top`).toBeGreaterThanOrEqual(at.top);
    expect(says.bottom, `${size} notice bottom`).toBeLessThanOrEqual(press.top);
    expect(press.bottom + 12, `${size} button`).toBeLessThanOrEqual(at.bottom);
    expect(list.clientHeight, `${size} list`).toBeGreaterThanOrEqual(44);
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await settle();
      await pictureViewport(`../../../../test-artifacts/late-starter/moved-${size}-${theme}.png`);
    }
  }
});

describe("the keyboard's place while the starter adds", () => {
  const drawn = () => starterAnswer("2099-09-20", BEFORE_ITEMS);
  const moved = () => starterAnswer("2099-06-19", LATE_ITEMS);
  const allPassed = () =>
    starterAnswer(
      "2020-06-19",
      LATE_ITEMS.map(([key, title, bucket]) => [key, title, bucket, "2020-01-01"] as const),
    );

  const allRemoved = () =>
    starterAnswer(
      "2099-09-20",
      BEFORE_ITEMS.map(
        ([key, title, bucket, due]) => [key, title, bucket, due, "removed"] as const,
      ),
    );

  async function expectFocusHeldBy(element: HTMLElement) {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve))),
    );
    expect(document.activeElement).toBe(element);
  }

  async function pressAdd() {
    authFetch.mockResolvedValueOnce(drawn());
    render(() => <ChecklistStarter weddingId="wed_1" canManage taskCount={3} />);
    const opener = screen.getByRole("button", { name: "Starter checklist" });
    await userEvent.click(opener);
    const dialog = within(await screen.findByRole("dialog", { name: "Starter checklist" }));
    const add = await dialog.findByRole("button", { name: "Add 5 tasks" });
    let answer!: (res: Response) => void;
    authFetch.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    add.focus();
    await userEvent.keyboard("{Enter}");
    await dialog.findByRole("button", { name: "Adding…" });
    await expectFocusHeldBy(add);
    return { opener, dialog, add, answer };
  }

  it.each([
    ["the dates are drawn again", moved, "Add 2 tasks"],
    ["they are drawn again with nothing ticked", allPassed, "Add 0 tasks"],
    ["every ticked task was removed since", allRemoved, "Add 0 tasks"],
    ["the read fails", () => json({}, 500), "Add 5 tasks"],
  ])("stays on Add when %s", async (_case, answered, label) => {
    const { dialog, add, answer } = await pressAdd();
    answer(answered());
    await dialog.findByRole("alert");
    expect(add.textContent).toBe(label);
    await expectFocusHeldBy(add);
  });

  it("stays on Add when the post fails", async () => {
    const { dialog, add, answer } = await pressAdd();
    authFetch.mockResolvedValueOnce(json({}, 500));
    answer(drawn());
    await dialog.findByRole("alert");
    expect(authFetch).toHaveBeenCalledTimes(3);
    await expectFocusHeldBy(add);
  });

  it("sends one add for a second Enter, and goes back to the button that opened it", async () => {
    const { opener, answer } = await pressAdd();
    await userEvent.keyboard("{Enter}");
    authFetch.mockResolvedValueOnce(json({ added: 5, tasks: [] }));
    answer(drawn());
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(authFetch).toHaveBeenCalledTimes(3);
    await expectFocusHeldBy(opener);
  });
});

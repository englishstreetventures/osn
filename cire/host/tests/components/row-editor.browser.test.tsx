import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import ChecklistView from "../../src/components/ChecklistView";
import VendorsView from "../../src/components/VendorsView";
import { __resetTasksCache, setCachedTasks, type TaskRow } from "../../src/lib/tasks-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";

const SHOTS = "../../../../e2e-artifacts/cire-host/row-editor";
const LONG = "Unbrokenvendornamethatrunsonandonwithoutasinglespaceinitatall";

const VENDOR: VendorRow = {
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  name: "Bower & Bloom",
  category: "florals",
  status: "researching",
  contactName: "Jo Park",
  email: "jo@bower.test",
  phone: "0400 000 001",
  notes: "Peonies in October, dahlias if they are late.\nDelivers to Kyneton.",
  quotedMinor: 480_000,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};
const TASK: TaskRow = {
  id: "tsk_1",
  weddingId: "wed_1",
  title: "Book the venue",
  notes: null,
  timeframeBucket: "12m",
  dueAt: "2098-06-20",
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
};

const patches = () =>
  authFetch.mock.calls
    .filter(([, init]) => init?.method === "PATCH")
    .map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  __resetTasksCache();
  __resetVendorsCache();
  authFetch.mockReset();
  authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === "PATCH"
      ? Response.json({ task: { ...TASK, ...JSON.parse(String(init.body)) } })
      : new Promise<Response>(() => {}),
  );
});

afterEach(() => {
  resetToasts();
  cleanup();
  delete document.documentElement.dataset.theme;
});

const mountTasks = (tasks: TaskRow[]) => {
  setCachedTasks("wed_1", tasks);
  render(() => (
    <div style={{ padding: "16px" }}>
      <ChecklistView weddingId="wed_1" canEdit={true} />
    </div>
  ));
};
const mountVendors = (vendors: VendorRow[], width?: string) => {
  setCachedVendors("wed_1", vendors);
  render(() => (
    <>
      <div class="@container/panel" style={{ padding: "16px", width }}>
        <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />
      </div>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
};
const openForm = async () => {
  await userEvent.click(screen.getAllByRole("button", { name: /^Edit / })[0]!);
  const form = await screen.findByRole("form", { name: /^Edit / });
  await Promise.all(document.getAnimations().map((a) => a.finished));
  return form;
};
const toMonth = async (due: HTMLInputElement) => {
  const probe = Object.assign(document.createElement("input"), {
    type: "date",
    value: "2098-06-20",
  });
  document.body.append(probe);
  probe.focus();
  await userEvent.keyboard("{ArrowUp}");
  const monthFirst = probe.value === "2098-07-20";
  probe.remove();
  due.blur();
  due.focus();
  if (!monthFirst) await userEvent.keyboard("{ArrowRight}");
};
const rootGutter = () => {
  const root = document.documentElement;
  const { overflow, scrollbarGutter } = root.style;
  root.style.overflow = "hidden";
  root.style.scrollbarGutter = "auto";
  const open = document.body.getBoundingClientRect().width;
  root.style.scrollbarGutter = "stable";
  const reserved = document.body.getBoundingClientRect().width;
  root.style.overflow = overflow;
  root.style.scrollbarGutter = scrollbarGutter;
  return open - reserved;
};
const layOutAt = (width: number, height: number) => page.viewport(width + rootGutter(), height);
const sideways = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
const pastTheRow = (form: HTMLElement) => {
  const row = form.closest("li")!;
  const edge = row.getBoundingClientRect().right;
  return [...row.querySelectorAll("*")]
    .filter((el) => el.getBoundingClientRect().right > edge)
    .map((el) => el.outerHTML.slice(0, 80));
};

describe("a task's due date, half typed", () => {
  it("is not sent as a cleared date, and keeps the parts still there", async () => {
    await page.viewport(1280, 800);
    mountTasks([TASK]);
    const form = await openForm();
    const due = within(form).getByLabelText<HTMLInputElement>(/^due/i);

    await toMonth(due);
    await userEvent.keyboard("{Backspace}");
    expect(due.value).toBe("");
    const refused = new Promise((done) => due.addEventListener("invalid", done, { once: true }));
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await refused;
    expect(patches()).toEqual([]);
    expect(form.isConnected).toBe(true);

    await toMonth(due);
    await userEvent.keyboard("03");
    expect(due.value).toBe("2098-03-20");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-03-20" }]));
  });
});

describe("a row being edited", () => {
  for (const width of [320, 390, 768, 1024, 1280]) {
    for (const theme of ["light", "dark"] as const) {
      it(`keeps a vendor's form inside its row at ${width}px, ${theme}`, async () => {
        await layOutAt(width, 1500);
        document.documentElement.dataset.theme = theme;
        mountVendors([
          VENDOR,
          { ...VENDOR, id: "ven_2", name: LONG, notes: LONG.repeat(3), sortOrder: 1 },
        ]);
        const form = await openForm();
        await document.fonts.ready;
        expect(sideways()).toBeLessThanOrEqual(0);
        expect(pastTheRow(form)).toEqual([]);
        await page.screenshot({ path: `${SHOTS}/vendor-${width}-${theme}.png` });
      });

      it(`keeps a task's form inside its row at ${width}px, ${theme}`, async () => {
        await layOutAt(width, 1500);
        document.documentElement.dataset.theme = theme;
        mountTasks([
          TASK,
          { ...TASK, id: "tsk_2", title: LONG, sortOrder: 1 },
          { ...TASK, id: "tsk_3", title: "Order the cake", dueAt: null, sortOrder: 2 },
          {
            ...TASK,
            id: "tsk_4",
            title: "Send the invitations",
            notes: "Ask Mum for the last three addresses.",
            sortOrder: 3,
          },
        ]);
        const form = await openForm();
        await document.fonts.ready;
        expect(sideways()).toBeLessThanOrEqual(0);
        expect(pastTheRow(form)).toEqual([]);
        await page.screenshot({ path: `${SHOTS}/task-${width}-${theme}.png` });
      });
    }
  }

  it("keeps a task with nothing filled in on one line at 390px", async () => {
    await layOutAt(390, 844);
    mountTasks([{ ...TASK, title: "Order the cake", dueAt: null }]);
    await document.fonts.ready;
    const title = screen.getByRole("button", { name: "Edit Order the cake" });
    const remove = screen.getByRole("button", { name: "Delete Order the cake" });
    expect(remove.getBoundingClientRect().top).toBeLessThan(title.getBoundingClientRect().bottom);
    expect(title.getBoundingClientRect().height).toBeLessThan(30);
    expect(title.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  });
});

describe("a vendor's form in a narrow pane of a wide window", () => {
  it("fills the row with a Category that stands alone on it", async () => {
    await layOutAt(1280, 1500);
    mountVendors([VENDOR], "340px");
    const form = await openForm();
    const box = (label: string) => within(form).getByLabelText(label).getBoundingClientRect();
    expect(box("Category").top).toBeGreaterThan(box("Vendor name").top);
    expect(box("Category").width).toBeCloseTo(box("Vendor name").width, 0);
  });
});

describe("a task title that wraps", () => {
  it("keeps its words inside the corners of its focus ring", async () => {
    await layOutAt(390, 844);
    mountTasks([{ ...TASK, title: "Book the venue and the marquee for the garden" }]);
    await document.fonts.ready;
    const title = screen.getByRole("button", { name: /^Edit / });
    title.focus();
    await userEvent.keyboard("{Shift}");
    const line = parseFloat(getComputedStyle(title).lineHeight);
    expect(title.getBoundingClientRect().height).toBeGreaterThan(line * 2);
    expect(parseFloat(getComputedStyle(title).borderTopLeftRadius)).toBeLessThan(line);
    await page.screenshot({ path: `${SHOTS}/task-title-focus-390.png` });
  });
});

describe("a deleted vendor's toast", () => {
  it("takes a keyboard press of ✕ to Undo, and Undo back to the vendor's ✕", async () => {
    mountVendors([VENDOR]);
    screen.getByRole("button", { name: `Delete ${VENDOR.name}` }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: `Undo deleting “${VENDOR.name}”` }),
      ),
    );
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: `Delete ${VENDOR.name}` }),
      ),
    );
  });

  it("keeps a long name inside a 320px screen", async () => {
    await layOutAt(320, 700);
    mountVendors([{ ...VENDOR, name: LONG }]);
    await userEvent.click(screen.getByRole("button", { name: `Delete ${LONG}` }));
    const toast = (await screen.findByText(/^Deleted/)).closest<HTMLElement>(".ui-toast")!;
    await Promise.all(toast.getAnimations().map((a) => a.finished));
    const box = toast.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    const undo = within(toast).getByRole("button", { name: `Undo deleting “${LONG}”` });
    expect(undo.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
    await page.screenshot({ path: `${SHOTS}/vendor-deleted-320.png` });
  });
});

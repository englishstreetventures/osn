import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { openVendor } from "../test-support/vendor-page";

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
beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  authFetch.mockReset();
  authFetch.mockImplementation(() => new Promise<Response>(() => {}));
});

afterEach(() => {
  resetToasts();
  cleanup();
  delete document.documentElement.dataset.theme;
});

const mountVendors = (vendors: VendorRow[], width?: string) => {
  setCachedBudget("wed_1", NO_BUDGET);
  setCachedVendors("wed_1", vendors);
  render(() => (
    <>
      <div class="@container/panel" style={{ padding: "16px", width }}>
        <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />
      </div>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
  openVendor(vendors.at(-1)!.name);
};
const openForm = async () => {
  await userEvent.click(screen.getAllByRole("button", { name: /^Edit / })[0]!);
  const form = await screen.findByRole("form", { name: /^Edit / });
  await Promise.all(document.getAnimations().map((a) => a.finished));
  return form;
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
  const row = form.closest("section")!;
  const edge = row.getBoundingClientRect().right;
  return [...row.querySelectorAll("*")]
    .filter((el) => el.getBoundingClientRect().right > edge)
    .map((el) => el.outerHTML.slice(0, 80));
};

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
    }
  }
});

describe("a vendor's form in a narrow pane of a wide window", () => {
  it("fills the row with a Service that stands alone on it", async () => {
    await layOutAt(1280, 1500);
    mountVendors([VENDOR], "340px");
    const form = await openForm();
    const box = (label: string) => within(form).getByLabelText(label).getBoundingClientRect();
    expect(box("Service").top).toBeGreaterThan(box("Vendor name").top);
    expect(box("Service").width).toBeCloseTo(box("Vendor name").width, 0);
  });
});

describe("a deleted vendor's toast", () => {
  it("takes a keyboard press of Delete to Undo, and Undo back to the vendor's name", async () => {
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
      expect(document.activeElement).toBe(screen.getByRole("button", { name: VENDOR.name })),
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

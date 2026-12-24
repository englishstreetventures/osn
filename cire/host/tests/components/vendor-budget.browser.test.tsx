import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
    activeProfileId: () => "p_me",
  }),
}));

import BudgetView from "../../src/components/BudgetView";
import EnquiriesView from "../../src/components/EnquiriesView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  enquiryRow,
  lineRow,
  paymentRow,
  taskRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";

const SHOTS = "../../../../e2e-artifacts/cire-host/vendor-budget";
const WIDTHS = [320, 390, 768, 1024, 1280] as const;
const THEMES = ["light", "dark"] as const;
const LONG = "Bower & Bloom of the Upper Yarra Valley and District";

beforeEach(() => {
  __resetBudgetCache();
  __resetEnquiriesCache();
  __resetTasksCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [
    vendorRow({ name: LONG, quotedMinor: 1_250_000, status: "quoted" }),
    vendorRow({ id: "ven_2", name: "The Glasshouse", category: "venue", sortOrder: 1 }),
  ];
  server.state.items = [
    lineRow({ name: "Flowers and arch", vendorId: "ven_1", quotedMinor: 1_190_000 }),
    lineRow({ id: "bit_2", name: "Hall hire", category: "venue", quotedMinor: null }),
    lineRow({ id: "bit_3", name: LONG_LINE, category: "attire", quotedMinor: null }),
  ];
  server.state.payments = [
    paymentRow({ amountMinor: 200_000, paidAt: 5 }),
    paymentRow({ id: "pay_2", label: "Balance", amountMinor: 990_000 }),
  ];
  server.state.tasks = [
    taskRow(),
    taskRow({
      id: "tsk_2",
      title: "Book the remaining suppliers",
      templateItem: "book-other-suppliers",
    }),
  ];
});

afterEach(() => {
  resetToasts();
  cleanup();
  document.documentElement.removeAttribute("data-theme");
});

const settled = () =>
  Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {})));

const wide = (el: Element) => el.scrollWidth - el.clientWidth;

const LONG_LINE =
  "Flowersforthearchandtheaislesandthetablesandthecakeandeverychairinthewholeglasshouse";

const offers = () =>
  [...document.querySelectorAll('[data-testid="quote-difference"] button')].map(
    (button) => button.getClientRects().length,
  );

const press = (name: string) =>
  screen.findByRole("button", { name }).then((b) => fireEvent.click(b));

function stacks(field: HTMLElement) {
  const reason = document.getElementById(field.getAttribute("aria-describedby")!)!;
  const label = document.querySelector(`label[for="${field.id}"]`)!;
  expect(label.getBoundingClientRect().top).toBeGreaterThan(reason.getBoundingClientRect().bottom);
}

async function held(view: string, theme: string, width: number, quotes: number) {
  await document.fonts.ready;
  await settled();
  expect(wide(document.documentElement)).toBeLessThanOrEqual(0);
  for (const row of document.querySelectorAll("main li")) expect(wide(row)).toBeLessThanOrEqual(0);
  expect(offers()).toEqual(Array.from({ length: quotes }, () => 1));
  const chosen = [...document.querySelectorAll<HTMLElement>("main .w-56 select")];
  expect(chosen.map((select) => select.getBoundingClientRect().width)).toEqual(
    chosen.map(() => 224),
  );
  await page.viewport(
    width,
    Math.max(400, Math.ceil(document.body.getBoundingClientRect().height)),
  );
  await page.screenshot({ path: `${SHOTS}/${view}-${width}-${theme}.png` });
  await page.viewport(width, 900);
}

describe.each(THEMES)("a vendor's budget, in %s", (theme) => {
  it.each(WIDTHS)("keeps inside the page at %dpx", async (width) => {
    document.documentElement.dataset["theme"] = theme;
    await page.viewport(width, 900);

    render(() => (
      <main style={{ padding: "16px" }}>
        <VendorsView weddingId={WEDDING} currency="AUD" canEdit />
      </main>
    ));
    await press(`Budget for ${LONG}`);
    const lines = await screen.findByLabelText("Budget line");
    fireEvent.change(lines, { target: { value: "new" } });
    await screen.findByLabelText("Name");
    stacks(lines);
    await held("vendors", theme, width, 1);
    await press("Cancel");
    fireEvent.change(screen.getByLabelText(`Status for ${LONG}`), { target: { value: "booked" } });
    await screen.findByRole("group", { name: "Tasks this booking may finish" });
    await held("booked", theme, width, 1);
    const [first, second] = [...document.querySelectorAll("fieldset label")].map((label) =>
      label.getBoundingClientRect(),
    );
    expect(second!.top - first!.bottom).toBeCloseTo(8, 0);
    cleanup();

    render(() => (
      <main style={{ padding: "16px" }}>
        <BudgetView weddingId={WEDDING} canEdit canManage vendorsOpen />
      </main>
    ));
    await press("Flowers and arch");
    await screen.findByLabelText("Vendor");
    await screen.findByTestId("quote-difference");
    await held("budget", theme, width, 1);
    await press("Hall hire");
    fireEvent.change(await screen.findByLabelText("Vendor"), { target: { value: "ven_2" } });
    await screen.findByRole("button", { name: "Save" });
    await held("budget-choice", theme, width, 0);
    cleanup();

    server.state.items = [lineRow({ name: "Table flowers" })];
    server.state.enquiries = [enquiryRow({ vendorName: LONG })];
    __resetBudgetCache();
    render(() => (
      <main style={{ padding: "16px" }}>
        <EnquiriesView weddingId={WEDDING} currency="AUD" canEdit />
      </main>
    ));
    fireEvent.click(await screen.findByRole("button", { name: /Bower/ }));
    await press("Add to budget");
    const choice = await screen.findByLabelText("Budget line");
    await waitFor(() => expect(within(choice).getAllByRole("option")).toHaveLength(3));
    stacks(choice);
    await held("enquiry", theme, width, 0);
  });
});

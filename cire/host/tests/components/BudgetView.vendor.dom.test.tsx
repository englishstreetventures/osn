import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  lineRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [
    vendorRow({ id: "ven_hall", name: "The Hall", category: "venue", quotedMinor: null }),
    vendorRow(),
  ];
  server.state.items = [lineRow()];
});

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = (over: { canEdit?: boolean; vendorsOpen?: boolean } = {}) =>
  render(() => (
    <BudgetView
      weddingId={WEDDING}
      canEdit={over.canEdit ?? true}
      canManage
      vendorsOpen={over.vendorsOpen ?? true}
    />
  ));
const toggle = () => screen.findByRole("button", { name: "Vendor for Flowers" });
const linked = () => screen.queryByTestId("line-vendor");
const open = async () => {
  fireEvent.click(await toggle());
  return screen.findByLabelText<HTMLSelectElement>("Vendor");
};
const save = (select: HTMLElement) =>
  fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Save" }));

describe("a budget line's vendor", () => {
  it("starts on nobody, lists the line's own category first, and links on Save", async () => {
    show();
    const select = await open();
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "No vendor",
      "Bower & Bloom",
      "The Hall",
    ]);
    fireEvent.change(select, { target: { value: "ven_1" } });
    expect(server.writes()).toEqual([]);
    save(select);
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(server.sent.at(-1)).toMatchObject({
      path: "/budget/items/bit_1/vendor",
      body: { vendorId: "ven_1", from: null },
    });
    expect(await toggle()).toHaveFocus();
  });

  it("unlinks on No vendor, keeping the figures", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    await waitFor(() => expect(linked()).toBeInTheDocument());
    const select = await open();
    expect(select.value).toBe("ven_1");
    fireEvent.change(select, { target: { value: "" } });
    save(select);
    await waitFor(() => expect(linked()).not.toBeInTheDocument());
    expect(server.state.items[0]).toMatchObject({ vendorId: null, quotedMinor: 480_000 });
  });

  it("opened before the vendors are read, still starts on the vendor the line has", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    const release = server.hold("GET /vendors");
    show();
    fireEvent.click(await toggle());
    expect(await screen.findByText("Loading your vendors…")).toBeInTheDocument();
    release();
    expect((await screen.findByLabelText<HTMLSelectElement>("Vendor")).value).toBe("ven_1");
  });

  it("Cancel sends nothing and hands focus back", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Cancel" }));
    expect(await toggle()).toHaveFocus();
    expect(server.writes()).toEqual([]);
  });

  it("is not read and not offered where the wedding has no Vendors", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show({ vendorsOpen: false });
    expect(await screen.findByText("Flowers")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Vendor for/ })).not.toBeInTheDocument();
    expect(linked()).not.toBeInTheDocument();
    expect(server.reads("/vendors")).toBe(0);
  });

  it("is not offered by an API that sends no marker, nor to a viewer, who still reads it", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show({ canEdit: false });
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(screen.queryByRole("button", { name: /^Vendor for/ })).not.toBeInTheDocument();
    cleanup();
    __resetBudgetCache();
    server.state.vendorLinks = false;
    show();
    await screen.findByText("Flowers");
    expect(screen.queryByRole("button", { name: /^Vendor for/ })).not.toBeInTheDocument();
  });

  it("reads the vendors again, once, for a line whose vendor the list does not hold", async () => {
    server.state.vendors = [];
    show();
    await screen.findByText("Flowers");
    await waitFor(() => expect(server.reads("/vendors")).toBe(1));
    cleanup();
    __resetBudgetCache();
    server.state.vendors = [vendorRow()];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(server.reads("/vendors")).toBe(2);
    cleanup();
    __resetBudgetCache();
    server.state.items = [lineRow({ vendorId: "ven_never" })];
    show();
    await screen.findByText("Flowers");
    await waitFor(() => expect(server.reads("/vendors")).toBe(3));
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(server.reads("/vendors")).toBe(3);
  });

  it("changes without closing what is half typed on the row", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^payments/ }));
    const label = await screen.findByLabelText<HTMLInputElement>("Payment label");
    fireEvent.input(label, { target: { value: "Depo" } });
    const select = await open();
    fireEvent.change(select, { target: { value: "" } });
    save(select);
    await waitFor(() => expect(linked()).not.toBeInTheDocument());
    expect(screen.getByLabelText<HTMLInputElement>("Payment label").value).toBe("Depo");
  });
});

describe("two writes to one line", () => {
  const cell = (name: string) => screen.findByLabelText<HTMLInputElement>(name);
  const type = async (name: string, value: string) =>
    fireEvent.change(await cell(name), { target: { value } });

  it("keep both figures when the second is typed before the first is answered", async () => {
    show();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    await type("Actual", "4900");
    expect((await cell("Actual")).value).toBe("4900.00");
    expect(server.writes()).toHaveLength(1);
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    await waitFor(() =>
      expect(server.state.items[0]).toMatchObject({ quotedMinor: 500_000, actualMinor: 490_000 }),
    );
    expect((await cell("Quote")).value).toBe("5000.00");
    expect((await cell("Actual")).value).toBe("4900.00");
  });

  it("keep a figure typed twice at the last one, whatever is answered first", async () => {
    show();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    await type("Quote", "5100");
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    expect((await cell("Quote")).value).toBe("5100.00");
    await waitFor(() => expect(server.state.items[0]!.quotedMinor).toBe(510_000));
    expect((await cell("Quote")).value).toBe("5100.00");
  });

  it("keep a link and the quote that was on its way", async () => {
    show();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toBeInTheDocument());
    expect((await cell("Quote")).value).toBe("5000.00");
    expect(server.state.items[0]).toMatchObject({ quotedMinor: 500_000, vendorId: "ven_1" });
  });
});

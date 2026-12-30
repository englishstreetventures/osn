import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  setCachedVendors,
  type VendorRow,
} from "../../src/lib/vendors-store";
import { NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";
import { openVendor, vendorDetails } from "../test-support/vendor-page";

const GONE = vendorRow({
  directoryVendorId: "dv_1",
  inviteEmail: "hello@rosewood-barn.example",
  listingGone: true,
});
const { listingGone: _unsaid, ...FROM_AN_OLDER_API } = GONE;
const LEFT = "No longer on Cire";

beforeEach(() => {
  setCachedBudget("wed_1", NO_BUDGET);
  authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
    Response.json({ vendor: { ...FROM_AN_OLDER_API, ...JSON.parse(String(init?.body ?? "{}")) } }),
  );
});
afterEach(() => {
  cleanup();
  resetToasts();
  __resetVendorsCache();
  __resetBudgetCache();
  authFetch.mockReset();
});

const show = (row: VendorRow, canEdit = true) => {
  setCachedVendors("wed_1", [row]);
  render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={canEdit} />);
  openVendor(row.name);
  return within(vendorDetails());
};
const buttons = () =>
  within(vendorDetails())
    .getAllByRole("button")
    .map((button) => button.textContent)
    .filter((words) => words !== "");

describe("a vendor whose listing was deleted", () => {
  it("says so where its listing is offered, with no Enquire and no invite", () => {
    const details = show(GONE);
    expect(details.getByText(LEFT)).toBeInTheDocument();
    expect(buttons()).toEqual(["Edit", "Delete"]);
  });

  it("says so still once a write has answered for it", async () => {
    const details = show(GONE);
    fireEvent.change(details.getByLabelText(`Status for ${GONE.name}`), {
      target: { value: "contacted" },
    });
    await waitFor(() => expect(authFetch).toHaveBeenCalled());
    await waitFor(() =>
      expect(details.getByLabelText(`Status for ${GONE.name}`)).toHaveValue("contacted"),
    );
    expect(details.getByText(LEFT)).toBeInTheDocument();
    expect(details.queryByRole("button", { name: /^Enquire/ })).toBeNull();
  });

  it("says so to a co-host who can only look", () => {
    expect(show(GONE, false).getByText(LEFT)).toBeInTheDocument();
  });
});

it.each([
  ["whose listing stands", { ...GONE, listingGone: false }],
  ["from an API that does not say", FROM_AN_OLDER_API],
])("a vendor %s offers Enquire and says nothing of leaving", (_which, row) => {
  const details = show(row);
  expect(details.getByRole("button", { name: `Enquire with ${row.name}` })).toBeInTheDocument();
  expect(details.queryByText(LEFT)).toBeNull();
});

it("a vendor found gone as an enquiry is sent says so in its details, and keeps the focus", async () => {
  authFetch.mockImplementation(async (url: string) =>
    url.endsWith("/reach")
      ? Response.json({ listing: { canReceive: true }, mustWait: null })
      : Response.json({ error: "enquiry_not_found" }, { status: 404 }),
  );
  const details = show({ ...GONE, listingGone: false });
  fireEvent.click(details.getByRole("button", { name: `Enquire with ${GONE.name}` }));
  const box = await screen.findByRole("textbox", { name: "Your message" });
  fireEvent.input(box, { target: { value: "Free in March?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(details.getByText(LEFT)).toBeInTheDocument();
  expect(details.queryByRole("button", { name: /^Enquire/ })).toBeNull();
  expect(hasCachedVendors("wed_1")).toBe(false);
  expect(vendorDetails()).toContainElement(document.activeElement as HTMLElement);
});

import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch: () => new Promise<Response>(() => {}) }),
}));

import EnquiryInbox from "../../src/components/EnquiryInbox";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { openVendor } from "../test-support/vendor-page";

const NAME = "Unbrokenvendornamethatrunsonandonwithoutasinglespaceinitatall";
const QUOTE = 9_000_000_000_000;
const AT = isoToEpochMilliseconds("2026-10-14T09:00:00Z");

const VENDOR = {
  id: "v_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  name: NAME,
  category: "florals",
  status: "researching",
  contactName: null,
  email: `${NAME}@example.com`,
  phone: null,
  notes: null,
  quotedMinor: QUOTE,
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
  inviteEmail: `${NAME}@example.com`,
} as VendorRow;

const ENQUIRY: EnquiryListItem = {
  id: "enq_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  vendorId: "v_1",
  zapChatId: null,
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "quoted",
  createdBy: "p_organiser",
  quotedMinor: QUOTE,
  lastMessageAt: AT,
  createdAt: AT,
  updatedAt: AT,
  vendorName: NAME,
  category: "florals",
};

function overhang(row: HTMLElement) {
  const edge = row.getBoundingClientRect().right;
  const name = within(row).getByText(NAME);
  return {
    past: [...row.querySelectorAll("*")]
      .filter((el) => el.getBoundingClientRect().right > edge)
      .map((el) => el.textContent),
    row: Math.max(0, row.scrollWidth - row.clientWidth),
    name: Math.max(0, name.scrollWidth - name.clientWidth),
  };
}

const HELD = { past: [], row: 0, name: 0 };

afterEach(() => {
  cleanup();
  __resetBudgetCache();
  __resetVendorsCache();
});

describe("a vendor's long name and large quote", () => {
  for (const width of [320, 390]) {
    it(`stay inside their row at ${width}px`, async () => {
      await page.viewport(width, 900);
      setCachedBudget("wed_1", NO_BUDGET);
      setCachedVendors("wed_1", [VENDOR]);
      render(() => (
        <div style={{ padding: "16px" }}>
          <VendorsView weddingId="wed_1" currency="KWD" canEdit canManage />
          <EnquiryInbox items={[ENQUIRY]} currency="KWD" canEdit onOpen={() => {}} />
        </div>
      ));
      await document.fonts.ready;

      openVendor(NAME);
      const vendorRow = screen.getByRole("button", { name: NAME }).closest("li")!;
      expect(overhang(vendorRow)).toEqual(HELD);
      expect(overhang(screen.getByRole("button", { name: /quoted/i }))).toEqual(HELD);
    });
  }
});

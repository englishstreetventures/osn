import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch: () => new Promise<Response>(() => {}) }),
}));

import EnquiryInbox from "../../src/components/EnquiryInbox";
import VendorsView from "../../src/components/VendorsView";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";

const NAME = "Unbrokenvendornamethatrunsonandonwithoutasinglespaceinitatall";
const QUOTE = 9_000_000_000_000;
const AT = Date.UTC(2026, 9, 14, 9);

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
  __resetVendorsCache();
});

describe("a vendor's long name and large quote", () => {
  for (const width of [320, 390]) {
    it(`stay inside their row at ${width}px`, async () => {
      await page.viewport(width, 900);
      setCachedVendors("wed_1", [VENDOR]);
      render(() => (
        <div style={{ padding: "16px" }}>
          <VendorsView weddingId="wed_1" currency="KWD" canEdit canManage />
          <EnquiryInbox items={[ENQUIRY]} currency="KWD" canEdit onOpen={() => {}} />
        </div>
      ));
      await document.fonts.ready;

      const vendorRow = screen.getByRole("button", { name: `Delete ${NAME}` }).closest("li")!;
      expect(overhang(vendorRow)).toEqual(HELD);
      expect(overhang(screen.getByRole("button", { name: /quoted/i }))).toEqual(HELD);
    });
  }

  it("keep a row's controls on one line at 1280px", async () => {
    await page.viewport(1280, 900);
    setCachedVendors("wed_1", [{ ...VENDOR, name: "Bower Marquees", email: null }]);
    render(() => (
      <div style={{ width: "940px" }}>
        <VendorsView weddingId="wed_1" currency="JPY" canEdit canManage />
      </div>
    ));
    await document.fonts.ready;

    const status = screen.getByRole("combobox", { name: "Status for Bower Marquees" });
    const remove = screen.getByRole("button", { name: "Delete Bower Marquees" });
    expect(remove.getBoundingClientRect().top).toBeLessThan(status.getBoundingClientRect().bottom);
  });
});

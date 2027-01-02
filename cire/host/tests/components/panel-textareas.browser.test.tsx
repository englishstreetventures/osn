import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_me" }),
}));

import { ReplyFormSample } from "../../src/components/RecordReplyForm";
import RegistryAddForm from "../../src/components/RegistryAddForm";
import RegistryEditForm from "../../src/components/RegistryEditForm";
import RegistrySettingsView from "../../src/components/RegistrySettingsView";
import VendorFields from "../../src/components/VendorFields";
import { createLinkPreviews } from "../../src/lib/link-preview";
import { createQuoteEntry } from "../../src/lib/quote-entry";
import {
  __resetRegistryCache,
  type RegistryItem,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import { PanelShell } from "../test-support/panel-shell";

const LONG = Array.from({ length: 60 }, (_, line) => `Line ${line} of a long note.`).join("\n");
const nothing = () => {};
const previews = createLinkPreviews(async () => new Response("{}", { status: 404 }));

const GIFT: RegistryItem = {
  id: "gift_1",
  weddingId: "wed_1",
  kind: "product",
  title: "Kettle",
  description: null,
  imageKey: null,
  imageCrop: null,
  externalUrl: null,
  priceMinor: null,
  quantityWanted: 1,
  quantityClaimed: 0,
  allowPartial: false,
  targetMinor: null,
  category: null,
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
};

const SNAPSHOT: RegistrySnapshot = {
  settings: {
    weddingId: "wed_1",
    published: false,
    headline: null,
    message: null,
    cashGiftsEnabled: false,
    shippingAddress: null,
    shippingVisibleFrom: null,
    stripeConnected: false,
    stripeConnectedByOsnProfileId: null,
    stripeAccountType: "express",
    stripeChargesEnabled: false,
    moneyGiftsBlockedBy: null,
    payoutHolderAbsent: false,
    stripeAccountGeneration: 0,
    updatedAt: null,
  },
  items: [],
  gifts: [],
  giftsHasMore: false,
  giftSummary: null,
  currency: "AUD",
  contributionsPrimaryMinor: 0,
  contributionsOtherCurrencyCount: 0,
  takesPayments: true,
  connectsExistingStripe: true,
};

const Vendor = () => (
  <VendorFields
    words={{ name: "", category: "venue", contactName: "", email: "", phone: "", notes: "" }}
    onType={nothing}
    quote={createQuoteEntry({
      weddingId: "wed_1",
      authFetch,
      currency: () => "AUD",
      stored: null,
    })}
    currency="AUD"
  />
);

const PAGES: [string, number, () => JSX.Element][] = [
  [
    "a new group gift",
    1,
    () => (
      <RegistryAddForm
        weddingId="wed_1"
        currency="AUD"
        previews={previews}
        onAdd={async () => null}
        onMissed={nothing}
        onBegun={nothing}
      />
    ),
  ],
  [
    "a gift being edited",
    1,
    () => (
      <RegistryEditForm
        weddingId="wed_1"
        item={GIFT}
        currency="AUD"
        previews={previews}
        onSave={async () => null}
        onSaved={nothing}
        onCancel={nothing}
        onMissed={nothing}
        onBegun={nothing}
      />
    ),
  ],
  [
    "the gift list's settings",
    2,
    () => <RegistrySettingsView weddingId="wed_1" canEdit canManage />,
  ],
  [
    "a recorded reply",
    1,
    () => (
      <ReplyFormSample
        opened={{
          eventId: "evt_1",
          eventName: "Ceremony",
          guestId: "gst_1",
          firstName: "Asha",
          lastName: "Rao",
          familyName: "Rao",
          plusOne: false,
          reply: null,
        }}
        compact={false}
      />
    ),
  ],
  ["a vendor's details", 1, Vendor],
];

afterEach(() => {
  cleanup();
  __resetRegistryCache();
});

describe("a long note typed in a module's panel", () => {
  it.each(PAGES)("has no grip and can all be read: %s", async (_name, count, page) => {
    setCachedRegistry("wed_1", SNAPSHOT);
    render(() => <PanelShell>{page()}</PanelShell>);
    const groupGift = screen.queryByRole("radio", { name: "A group gift" });
    if (groupGift) fireEvent.click(groupGift);
    const boxes = (await screen.findAllByRole<HTMLTextAreaElement>("textbox")).filter(
      (box) => box.tagName === "TEXTAREA",
    );
    expect(boxes).toHaveLength(count);
    for (const box of boxes) {
      expect(getComputedStyle(box).resize).toBe("none");
      box.value = LONG;
      box.scrollTop = box.scrollHeight;
      expect(box.scrollTop + box.clientHeight).toBeGreaterThanOrEqual(box.scrollHeight - 1);
      expect(["auto", "scroll"]).toContain(getComputedStyle(box).overflowY);
    }
  });
});

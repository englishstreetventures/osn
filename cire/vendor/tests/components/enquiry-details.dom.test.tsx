import { cleanup, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";

import VendorEnquiryInbox from "../../src/components/VendorEnquiryInbox";
import VendorEnquiryThread from "../../src/components/VendorEnquiryThread";
import type { VendorEnquiryListItem } from "../../src/lib/enquiries-store";
import { createEnquiryInbox } from "../../src/lib/enquiry-inbox";

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: async () => new Response(JSON.stringify({ messages: [] }), { status: 200 }),
  }),
}));

afterEach(cleanup);

const item = (over: Partial<VendorEnquiryListItem>): VendorEnquiryListItem => ({
  id: "enq_1",
  weddingId: "w1",
  directoryVendorId: "dv1",
  vendorId: "v1",
  zapChatId: null,
  status: "open",
  createdBy: "p1",
  quotedMinor: null,
  currency: "AUD",
  lastMessageAt: Date.now(),
  createdAt: Date.now(),
  updatedAt: Date.now(),
  vendorName: "Blooms",
  category: "florals",
  weddingName: "Alex and Sam",
  ...over,
});

const inboxOf = (row: VendorEnquiryListItem) =>
  render(() => {
    const inbox = createEnquiryInbox(async () => ({ enquiries: [row], nextCursor: null }));
    return <VendorEnquiryInbox inbox={inbox} onOpen={() => {}} />;
  });

it("shows an inbox row's details in one line, and nothing for the ones left out", async () => {
  inboxOf(item({ details: { events: [{ date: "2027-03-06" }], area: "Bowral" } }));
  const row = await screen.findByRole("button", { name: /Alex and Sam/ });
  expect(row).toHaveTextContent("Sat, 6 Mar 2027 · Bowral");
  expect(row).not.toHaveTextContent(/guests/i);
});

it("leaves a row with no details as it was", async () => {
  inboxOf(item({}));
  const row = await screen.findByRole("button", { name: /Alex and Sam/ });
  expect(row).not.toHaveTextContent("·");
});

const thread = (details: VendorEnquiryListItem["details"]) =>
  render(() => (
    <VendorEnquiryThread
      enquiryId="enq_1"
      currency="AUD"
      details={details}
      ownProfileId="p-vendor"
      onBack={() => {}}
    />
  ));

it("shows the details above the messages, for a member who may only read too", async () => {
  thread({ events: [{ date: "2027-03-06", name: "Garden Ceremony" }], guestCount: 120 });
  expect(await screen.findByRole("heading", { name: "From the couple" })).toBeInTheDocument();
  expect(screen.getAllByRole("definition").map((el) => el.textContent)).toEqual([
    "Garden Ceremony on Sat, 6 Mar 2027",
    "About 120",
  ]);
});

it("has no details heading on an enquiry without any", async () => {
  thread(undefined);
  await screen.findByText("Send a quote");
  expect(screen.queryByRole("heading", { name: "From the couple" })).not.toBeInTheDocument();
});

it("shows the details to a member who may only read", async () => {
  render(() => (
    <VendorEnquiryThread
      enquiryId="enq_1"
      currency="AUD"
      details={{ area: "Bowral" }}
      ownProfileId="p-vendor"
      canReply={false}
      onBack={() => {}}
    />
  ));
  expect(await screen.findByRole("heading", { name: "From the couple" })).toBeInTheDocument();
  expect(screen.getByRole("definition")).toHaveTextContent("Bowral");
  expect(screen.queryByText("Send a quote")).not.toBeInTheDocument();
});

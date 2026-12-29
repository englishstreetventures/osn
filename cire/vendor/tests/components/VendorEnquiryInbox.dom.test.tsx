import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import VendorEnquiryInbox from "../../src/components/VendorEnquiryInbox";
import type { VendorEnquiryListItem, VendorEnquiryPage } from "../../src/lib/enquiries-store";
import { createEnquiryInbox } from "../../src/lib/enquiry-inbox";

const mockListEnquiries = vi.fn<(cursor?: string) => Promise<VendorEnquiryPage>>();

const pageOf = (enquiries: VendorEnquiryListItem[], nextCursor: string | null = null) => ({
  enquiries,
  nextCursor,
});

function renderInbox(onOpen: (item: VendorEnquiryListItem) => void = vi.fn()) {
  return render(() => {
    const inbox = createEnquiryInbox(mockListEnquiries);
    return <VendorEnquiryInbox inbox={inbox} onOpen={onOpen} />;
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const baseItem: VendorEnquiryListItem = {
  id: "enq-1",
  weddingId: "w1",
  directoryVendorId: "dv1",
  vendorId: "v1",
  status: "open" as const,
  canReply: true,
  willEmail: false,
  routing: "thread",
  emailed: false,
  quotedMinor: null,
  currency: "AUD",
  lastMessageAt: epochMilliseconds() - 3600_000,
  createdAt: epochMilliseconds() - 86_400_000,
  updatedAt: epochMilliseconds() - 3600_000,
  vendorName: "Blooms & Co",
  category: "florals",
  weddingName: "Alex & Sam",
};

describe("VendorEnquiryInbox", () => {
  it("renders a row with weddingName and category label", async () => {
    mockListEnquiries.mockResolvedValue(pageOf([baseItem]));
    renderInbox();
    await waitFor(() => expect(screen.getByText("Alex & Sam")).toBeInTheDocument());
    expect(screen.getByText("Florals")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Alex & Sam/ })).not.toHaveTextContent("$");
  });

  it("calls onOpen with the enquiry when a row is clicked", async () => {
    mockListEnquiries.mockResolvedValue(pageOf([baseItem]));
    const onOpen = vi.fn();
    renderInbox(onOpen);
    await waitFor(() => expect(screen.getByText("Alex & Sam")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Alex & Sam/i }));
    expect(onOpen).toHaveBeenCalledWith(baseItem);
  });

  it("shows an empty-state message when there are no enquiries", async () => {
    mockListEnquiries.mockResolvedValue(pageOf([]));
    renderInbox();
    await waitFor(() => expect(screen.getByText(/no enquiries yet/i)).toBeInTheDocument());
  });

  it("shows an error state when listEnquiries rejects", async () => {
    mockListEnquiries.mockRejectedValue(new Error("network error"));
    renderInbox();
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });

  it("shows the quoted amount when quotedMinor is set", async () => {
    const quotedItem = { ...baseItem, quotedMinor: 250000 };
    mockListEnquiries.mockResolvedValue(pageOf([quotedItem]));
    renderInbox();
    await waitFor(() => expect(screen.getByText("Alex & Sam")).toBeInTheDocument());
    expect(screen.getByText(/2[,.]?500/)).toBeInTheDocument();
  });

  it("prints each quote in its own wedding's currency and minor unit", async () => {
    mockListEnquiries.mockResolvedValue(
      pageOf([
        { ...baseItem, id: "jpy", weddingName: "Yen", currency: "JPY", quotedMinor: 50_000 },
        { ...baseItem, id: "kwd", weddingName: "Dinar", currency: "KWD", quotedMinor: 1500 },
      ]),
    );
    renderInbox();
    expect(
      await screen.findByRole("button", { name: /^Yen.*(¥|JPY\s)50,000/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Dinar.*KWD\s1\.500/ })).toBeInTheDocument();
  });

  it("prints no figure for a quote whose currency the API did not send", async () => {
    mockListEnquiries.mockResolvedValue(
      pageOf([{ ...baseItem, currency: undefined, quotedMinor: 50_000 }]),
    );
    renderInbox();
    expect(await screen.findByRole("button", { name: /Alex & Sam/ })).not.toHaveTextContent(/50/);
  });

  it("never renders a negative age when the server clock runs ahead", async () => {
    mockListEnquiries.mockResolvedValue(
      pageOf([{ ...baseItem, lastMessageAt: epochMilliseconds() + 90_000 }]),
    );
    renderInbox();

    const age = await screen.findByText(/ago$/);
    expect(age).toHaveTextContent("0m ago");
  });

  it("gives the last message's moment to a machine as well as a reader", async () => {
    mockListEnquiries.mockResolvedValue(
      pageOf([{ ...baseItem, lastMessageAt: isoToEpochMilliseconds("2026-10-14T00:00:00.000Z") }]),
    );
    renderInbox();
    expect(await screen.findByText(/ago$/)).toHaveAttribute("datetime", "2026-10-14T00:00:00.000Z");
  });

  it("formats the three bands it has", async () => {
    for (const [offsetMs, expected] of [
      [5 * 60_000, "5m ago"],
      [3 * 3600_000, "3h ago"],
      [6 * 86_400_000, "6d ago"],
    ] as const) {
      mockListEnquiries.mockResolvedValue(
        pageOf([{ ...baseItem, lastMessageAt: epochMilliseconds() - offsetMs }]),
      );
      const { unmount } = renderInbox();
      const age = await screen.findByText(/ago$/);
      expect({ expected, got: age.textContent }).toEqual({ expected, got: expected });
      unmount();
    }
  });

  it("loads the next page under the first, and stops offering one after the last", async () => {
    mockListEnquiries
      .mockResolvedValueOnce(pageOf([baseItem], "1700.enq-1"))
      .mockResolvedValueOnce(
        pageOf([{ ...baseItem, id: "enq-0", weddingName: "Kim & Lee" }], null),
      );
    renderInbox();

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    expect(await screen.findByText("Kim & Lee")).toBeInTheDocument();
    expect(screen.getByText("Alex & Sam")).toBeInTheDocument();
    expect(mockListEnquiries).toHaveBeenLastCalledWith("1700.enq-1");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /load more/i })).not.toBeInTheDocument(),
    );
  });

  it("clears the inbox and says so when the next page fails", async () => {
    mockListEnquiries
      .mockResolvedValueOnce(pageOf([baseItem], "1700.enq-1"))
      .mockRejectedValueOnce(new Error("forbidden"));
    renderInbox();

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    expect(await screen.findByText(/could not load enquiries/i)).toBeInTheDocument();
    expect(screen.queryByText("Alex & Sam")).not.toBeInTheDocument();
  });

  it("moves focus to the first new row and announces how many arrived", async () => {
    mockListEnquiries.mockResolvedValueOnce(pageOf([baseItem], "1700.enq-1")).mockResolvedValueOnce(
      pageOf([
        { ...baseItem, id: "enq-0", weddingName: "Kim & Lee", lastMessageAt: 1 },
        { ...baseItem, id: "enq-00", weddingName: "Ana & Bo", lastMessageAt: 0 },
      ]),
    );
    renderInbox();

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    await waitFor(() => expect(screen.getByRole("button", { name: /Kim & Lee/ })).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("2 more enquiries loaded");
  });

  it("keeps the button focusable while the next page loads", async () => {
    mockListEnquiries
      .mockResolvedValueOnce(pageOf([baseItem], "1700.enq-1"))
      .mockReturnValueOnce(new Promise(() => {}));
    renderInbox();

    const button = await screen.findByRole("button", { name: "Load more enquiries" });
    fireEvent.click(button);

    const loading = await screen.findByRole("button", { name: "Loading…" });
    expect(loading).toHaveAttribute("aria-disabled", "true");
    expect(loading).not.toBeDisabled();
    fireEvent.click(loading);
    expect(mockListEnquiries).toHaveBeenCalledTimes(2);
  });

  it("still holds the loaded pages when it mounts again after a thread", async () => {
    mockListEnquiries
      .mockResolvedValueOnce(pageOf([baseItem], "1700.enq-1"))
      .mockResolvedValueOnce(pageOf([{ ...baseItem, id: "enq-0", weddingName: "Kim & Lee" }], null))
      .mockResolvedValueOnce(pageOf([baseItem], "1700.enq-1"))
      .mockResolvedValueOnce(
        pageOf([{ ...baseItem, id: "enq-0", weddingName: "Kim & Lee" }], null),
      );
    const [shown, setShown] = createSignal(true);
    render(() => {
      const inbox = createEnquiryInbox(mockListEnquiries);
      return (
        <Show when={shown()}>
          <VendorEnquiryInbox inbox={inbox} onOpen={vi.fn()} />
        </Show>
      );
    });
    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));
    await screen.findByText("Kim & Lee");

    setShown(false);
    flush();
    setShown(true);
    flush();

    expect(screen.getByText("Kim & Lee")).toBeInTheDocument();
    await waitFor(() => expect(mockListEnquiries).toHaveBeenCalledTimes(4));
    expect(screen.getByText("Kim & Lee")).toBeInTheDocument();
    expect(screen.getByText("Alex & Sam")).toBeInTheDocument();
  });
});

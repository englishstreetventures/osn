import { createRoot, createSignal, flush } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetDirectoryCache,
  dropDirectoryPage,
  freshOpenedListing,
  type OpenedListing,
  readOpenedListing,
} from "../../src/lib/directory-store";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";
import { createEnquiryMove } from "../../src/lib/enquiry-move";
import {
  __resetVendorsCache,
  hasCachedVendors,
  markListingGone,
  peekCachedVendors,
} from "../../src/lib/vendors-store";

const WEDDING = "wed_1";

beforeEach(() => {
  __resetDirectoryCache();
  __resetVendorsCache();
});

describe("a listing whose vendor has left Cire", () => {
  it("is marked with no vendors read yet, and makes no list of its own", () => {
    markListingGone(WEDDING, "dv_1");
    expect(peekCachedVendors(WEDDING)).toBeNull();
    expect(hasCachedVendors(WEDDING)).toBe(false);
  });

  it("leaves its enquiry with no move on its way", async () => {
    const enquiry = {
      id: "enq_1",
      weddingId: WEDDING,
      directoryVendorId: "dv_1",
      routing: "email",
      status: "open",
    } as EnquiryListItem;
    const closed = { ...enquiry, status: "closed" };
    const authFetch = async (input: string) =>
      Response.json(
        input.endsWith("/move")
          ? { enquiry: closed, outcome: "moved" }
          : { sharing: { enquired: "can_move" } },
      );
    const onClosed = vi.fn();
    const onMoved = vi.fn();
    const [open] = createSignal<EnquiryListItem | null>(enquiry);
    const { move, dispose } = createRoot((stop) => ({
      dispose: stop,
      move: createEnquiryMove({
        weddingId: WEDDING,
        authFetch,
        enquiry: open,
        onClosed,
        onMoved,
        onUnchanged: vi.fn(),
        onGone: vi.fn(),
        onFailed: vi.fn(),
      }),
    }));
    flush();
    await vi.waitFor(() => expect(move.state("enq_1")).toBe("offered"));
    const moved = move.move(enquiry);
    flush();
    expect(move.state("enq_1")).toBe("moving");
    await moved;
    flush();
    expect(onClosed).toHaveBeenCalledExactlyOnceWith(enquiry, closed);
    expect(onMoved).not.toHaveBeenCalled();
    expect(move.state("enq_1")).toBeNull();
    dispose();
  });
});

describe("a listing opened again after its page was dropped", () => {
  const LISTING = { email: null, phone: null } as OpenedListing;

  it.each(["fails", "answers"])("keeps the new answer when the old read %s late", async (how) => {
    let settle = () => {};
    const old = readOpenedListing(
      WEDDING,
      "dv_1",
      () =>
        new Promise<OpenedListing>((answer, fail) => {
          settle = () => (how === "fails" ? fail(new Error("late")) : answer({ ...LISTING }));
        }),
    );
    dropDirectoryPage(WEDDING);
    await readOpenedListing(WEDDING, "dv_1", async () => LISTING);
    settle();
    await old.catch(() => {});
    expect(freshOpenedListing(WEDDING, "dv_1")).toBe(LISTING);
  });
});

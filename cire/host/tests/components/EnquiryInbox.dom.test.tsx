import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import EnquiryInbox from "../../src/components/EnquiryInbox";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";
import { chipLook } from "../test-support/chip-look";

const item = (o: Partial<EnquiryListItem> = {}): EnquiryListItem => ({
  id: "enq_1",
  weddingId: "w",
  directoryVendorId: "dv",
  vendorId: "v",
  zapChatId: "c",
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "quoted",
  createdBy: "p",
  quotedMinor: 250000,
  lastMessageAt: 1,
  createdAt: 1,
  updatedAt: 1,
  vendorName: "Blue Roses",
  category: "florals",
  ...o,
});
afterEach(cleanup);

describe("EnquiryInbox", () => {
  it("shows an empty state when there are no enquiries", () => {
    render(() => <EnquiryInbox items={[]} canEdit={true} currency="AUD" onOpen={() => {}} />);
    expect(screen.getByText(/no enquiries yet/i)).toBeInTheDocument();
  });
  it.each([
    { canEdit: true, says: /^Ask a vendor/ },
    { canEdit: false, says: /^The wedding's owners and editors ask/ },
  ])("tells a host who can edit ($canEdit) what fills the empty list", ({ canEdit, says }) => {
    render(() => <EnquiryInbox items={[]} canEdit={canEdit} currency="AUD" onOpen={() => {}} />);
    expect(screen.getByText(says)).toBeInTheDocument();
  });
  it("renders a row and fires onOpen", () => {
    const onOpen = vi.fn();
    render(() => <EnquiryInbox items={[item()]} canEdit={true} currency="AUD" onOpen={onOpen} />);
    expect(screen.getByText("Blue Roses")).toBeInTheDocument();
    expect(screen.getByText("Florals")).toBeInTheDocument();
    expect(chipLook(screen.getByText("Florals"))).toEqual({
      tone: "neutral",
      variant: "filled",
      treatment: "tag",
    });
    expect(screen.getByText(/\$2,500(?!\.)/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Blue Roses"));
    expect(onOpen).toHaveBeenCalledWith("enq_1");
  });

  it.each([Number.NaN, undefined])("draws a row with no date for a last message at %s", (at) => {
    const undated = item({ lastMessageAt: at as number });
    render(() => (
      <EnquiryInbox items={[undated]} canEdit={true} currency="AUD" onOpen={() => {}} />
    ));
    const row = screen.getByText("Blue Roses").closest("button")!;
    const today = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format();
    expect(row.textContent).not.toContain(today);
    expect(row.textContent).not.toContain("Invalid");
    expect([...row.children].filter((part) => part.textContent === "")).toEqual([]);
  });

  it("marks the open enquiry with aria-current", () => {
    render(() => (
      <EnquiryInbox
        items={[item(), item({ id: "enq_2", vendorName: "Southbank Strings" })]}
        canEdit={true}
        currency="AUD"
        selectedId="enq_2"
        onOpen={() => {}}
      />
    ));
    expect(screen.getByRole("button", { name: /Southbank Strings/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("button", { name: /Blue Roses/ })).not.toHaveAttribute("aria-current");
  });

  it("marks no row when nothing is open", () => {
    render(() => <EnquiryInbox items={[item()]} canEdit={true} currency="AUD" onOpen={() => {}} />);
    expect(screen.getByRole("button", { name: /Blue Roses/ })).not.toHaveAttribute("aria-current");
  });

  it("marks no row when the selection matches nothing in the list", () => {
    render(() => (
      <EnquiryInbox
        items={[item()]}
        canEdit={true}
        currency="AUD"
        selectedId="enq_missing"
        onOpen={() => {}}
      />
    ));
    expect(screen.getByRole("button", { name: /Blue Roses/ })).not.toHaveAttribute("aria-current");
  });

  it("marks exactly one row across a longer list", () => {
    render(() => (
      <EnquiryInbox
        items={[
          item(),
          item({ id: "enq_2", vendorName: "Southbank Strings" }),
          item({ id: "enq_3", vendorName: "Ivy & Ash" }),
        ]}
        canEdit={true}
        currency="AUD"
        selectedId="enq_2"
        onOpen={() => {}}
      />
    ));
    const marked = screen
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-current") !== null);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveAccessibleName(/Southbank Strings/);
  });

  it("offers the next page under the list while one follows, and asks for it", () => {
    const onLoadMore = vi.fn();
    render(() => (
      <EnquiryInbox
        items={[item()]}
        canEdit={true}
        currency="AUD"
        onOpen={() => {}}
        hasMore
        onLoadMore={onLoadMore}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Load more enquiries" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("holds the button while the next page is on its way, without taking its focus", () => {
    const onLoadMore = vi.fn(async () => {});
    render(() => (
      <EnquiryInbox
        items={[item()]}
        canEdit={true}
        currency="AUD"
        onOpen={() => {}}
        hasMore
        loadingMore
        onLoadMore={onLoadMore}
      />
    ));
    const button = screen.getByRole("button", { name: "Loading…" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it("moves focus to the first new row and announces how many arrived", async () => {
    const [items, setItems] = createSignal([item({ id: "enq_new", vendorName: "Blue Roses" })]);
    render(() => (
      <EnquiryInbox
        items={items()}
        canEdit={true}
        currency="AUD"
        onOpen={() => {}}
        hasMore
        onLoadMore={async () => {
          setItems((rows) => [...rows, item({ id: "enq_old", vendorName: "Old Oak Films" })]);
        }}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Load more enquiries" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Old Oak Films/ })).toHaveFocus(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("1 more enquiry loaded");
  });

  it.each([
    { what: "adds a row at the top", kept: ["enq_a", "enq_b"] },
    { what: "takes the rows out", kept: [] },
  ])("counts and focuses the page's own rows when a refresh meanwhile $what", async ({ kept }) => {
    const at = (id: string, lastMessageAt: number) =>
      item({ id, vendorName: `Vendor ${id}`, lastMessageAt });
    const held = [at("enq_a", 90), at("enq_b", 80)];
    const [items, setItems] = createSignal(held);
    render(() => (
      <EnquiryInbox
        items={items()}
        canEdit={true}
        currency="AUD"
        onOpen={() => {}}
        hasMore
        onLoadMore={async () => {
          setItems([
            at("enq_new", 99),
            ...held.filter(({ id }) => kept.includes(id)),
            at("enq_y", 20),
            at("enq_z", 10),
          ]);
        }}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Load more enquiries" }));

    await waitFor(() => expect(screen.getByRole("button", { name: /enq_y/ })).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("2 more enquiries loaded");
  });

  it("offers no next page once the last one is loaded", () => {
    render(() => <EnquiryInbox items={[item()]} canEdit={true} currency="AUD" onOpen={() => {}} />);
    expect(screen.queryByRole("button", { name: /load more/i })).not.toBeInTheDocument();
  });

  it("prints no figure for an enquiry with no quote", () => {
    render(() => (
      <EnquiryInbox
        items={[item({ quotedMinor: null })]}
        canEdit={true}
        currency="AUD"
        onOpen={() => {}}
      />
    ));
    expect(screen.getByRole("button")).not.toHaveTextContent("$");
  });

  it("prints no figure until the currency is known", () => {
    render(() => (
      <EnquiryInbox items={[item()]} canEdit={true} currency={null} onOpen={() => {}} />
    ));
    expect(screen.getByRole("button")).not.toHaveTextContent(/2,?500/);
  });

  it("looks again at no row but the two that open and close", async () => {
    const looked = new Set<string>();
    const watched = (id: string) =>
      Object.defineProperty(item({ vendorName: id }), "id", {
        enumerable: true,
        get: () => {
          looked.add(id);
          return id;
        },
      });
    const items = ["enq_1", "enq_2", "enq_3", "enq_4", "enq_5"].map(watched);
    const [selectedId, setSelectedId] = createSignal<string | null>(null);
    render(() => (
      <EnquiryInbox
        items={items}
        canEdit={true}
        currency="AUD"
        selectedId={selectedId()}
        onOpen={() => {}}
      />
    ));
    const marked = () =>
      screen
        .getAllByRole("button")
        .filter((row) => row.getAttribute("aria-current") === "true")
        .map((row) => row.textContent?.slice(0, 5));
    looked.clear();

    setSelectedId("enq_2");
    await waitFor(() => expect(marked()).toEqual(["enq_2"]));
    expect([...looked].filter((id) => id !== "enq_2")).toEqual([]);

    looked.clear();
    setSelectedId("enq_4");
    await waitFor(() => expect(marked()).toEqual(["enq_4"]));
    expect([...looked].filter((id) => id !== "enq_2" && id !== "enq_4")).toEqual([]);

    looked.clear();
    setSelectedId(null);
    await waitFor(() => expect(marked()).toEqual([]));
    expect([...looked].filter((id) => id !== "enq_4")).toEqual([]);
  });

  it("keeps the focus on a row that new activity moves to the top", async () => {
    const first = item({ id: "enq_a", vendorName: "Blue Roses" });
    const second = item({ id: "enq_b", vendorName: "Ivy & Ash" });
    const third = item({ id: "enq_c", vendorName: "Old Oak Films" });
    const [items, setItems] = createSignal([first, second, third]);
    render(() => <EnquiryInbox items={items()} canEdit={true} currency="AUD" onOpen={() => {}} />);
    const row = screen.getByRole("button", { name: /Old Oak Films/ });
    row.focus();

    setItems([{ ...third, lastMessageAt: 9, quotedMinor: 480000 }, first, second]);

    await waitFor(() => expect(row).toHaveTextContent("$4,800"));
    expect(screen.getAllByRole("button")[0]).toBe(row);
    expect(row).toHaveFocus();
  });
});

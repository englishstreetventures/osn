import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EnquiryListItem, EnquiryMessage } from "../../src/lib/enquiries-store";
import { __resetEnquiriesCache, setCachedEnquiries } from "../../src/lib/enquiries-store";

/**
 * EnquiriesView — the container that wires the store + API helpers into the
 * EnquiryInbox ↔ EnquiryThread surface. Tests:
 * - inbox rows render from a pre-seeded store;
 * - the non-E2E notice is visible in the thread;
 * - Back returns to the inbox;
 * - when the store is empty the container calls fetchEnquiries.
 */

const authFetch = vi.fn();
const activeProfileId = vi.fn(() => "p_me");

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId }),
}));

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const redirectToLogin = vi.fn();

// `isAuthExpired` comes from the REAL module, not a stand-in. A
// hand-written copy would only re-implement one arm, so the point of
// consolidating on the shared helper — that `lib/api.test.ts`'s shape
// assertions transitively protect this call site — would be lost.
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  redirectToLogin,
}));

const makeItem = (over: Partial<EnquiryListItem> = {}): EnquiryListItem => ({
  id: "enq_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  vendorId: "ven_1",
  zapChatId: null,
  status: "open",
  createdBy: "p_me",
  quotedMinor: null,
  lastMessageAt: Date.now(),
  createdAt: Date.now(),
  updatedAt: Date.now(),
  vendorName: "Blue Roses",
  category: "florals",
  ...over,
});

/** Mirror of `EnquiryInbox`'s private `shortDate` — what a row actually renders. */
const shortDate = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const makeMessage = (over: Partial<EnquiryMessage> = {}): EnquiryMessage => ({
  id: "msg_1",
  senderProfileId: "p_vendor",
  body: "Hello, we would love to work with you!",
  createdAt: Date.now(),
  ...over,
});

beforeEach(() => {
  __resetEnquiriesCache();
  vi.mocked(toast.error).mockClear();
  redirectToLogin.mockReset();
  authFetch.mockReset();
  activeProfileId.mockReturnValue("p_me");
});

afterEach(() => {
  cleanup();
});

// Lazy import so mocks take effect before module evaluation.
async function importComponent() {
  const { default: EnquiriesView } = await import("../../src/components/EnquiriesView");
  return EnquiriesView;
}

describe("EnquiriesView", () => {
  it("renders inbox rows from the pre-seeded store", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByText("Blue Roses")).toBeInTheDocument();
  });

  // The bug this replaced: the old inlined predicate read `_tag` first and
  // returned false for any OTHER tag, so an Effect-wrapped expiry never reached
  // the printout check and the organiser was left on an empty inbox.
  it("redirects to sign-in when the initial load fails with an expiry", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockRejectedValue(
      Object.assign(new Error("boom"), {
        toString: () => "(FiberFailure) AuthExpiredError: session gone",
      }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
  });

  it("sends an organiser whose session has expired to sign in from a thread", async () => {
    const EnquiriesView = await importComponent();
    // A cached inbox, so the only read that can fail is the thread's.
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockRejectedValue(
      Object.assign(new Error("boom"), {
        toString: () => "(FiberFailure) AuthExpiredError: session gone",
      }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(String(authFetch.mock.calls[0]![0])).toMatch(/\/enquiries\/enq_1\/messages$/);
  });

  it("does not redirect on an unrelated load failure", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockRejectedValue(new Error("network down"));

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    await waitFor(() => expect(authFetch).toHaveBeenCalled());
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it("shows an empty-state when the store has no enquiries", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", []);
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByText(/no enquiries yet/i)).toBeInTheDocument();
  });

  it("loads the next page under the first, and stops offering one after the last", async () => {
    const EnquiriesView = await importComponent();
    // Fixed times, page one's newer than page two's, as the server sends them.
    authFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          enquiries: [makeItem({ id: "enq_new", lastMessageAt: 2_000_000 })],
          nextCursor: "2000.enq_new",
        }),
        { status: 200 },
      ),
    );
    authFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          enquiries: [
            makeItem({ id: "enq_old", vendorName: "Old Oak Films", lastMessageAt: 1_000_000 }),
          ],
          nextCursor: null,
        }),
        { status: 200 },
      ),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    expect(await screen.findByText("Old Oak Films")).toBeInTheDocument();
    const rows = screen.getAllByRole("button", { name: /Blue Roses|Old Oak Films/ });
    expect(rows.map((r) => r.textContent?.includes("Old Oak Films"))).toEqual([false, true]);
    expect(String(authFetch.mock.calls[1]![0])).toMatch(/\/enquiries\?cursor=2000\.enq_new$/);
    // Neither "Load more enquiries" nor its loading state: no button at all.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /load more enquiries|loading…/i }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows the next page loading on the button until it lands", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ enquiries: [makeItem()], nextCursor: "1784.enq_1" }), {
        status: 200,
      }),
    );
    authFetch.mockReturnValueOnce(new Promise(() => {}));
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    expect(await screen.findByRole("button", { name: "Loading…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("sends an organiser whose session has expired to sign in from a next page", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ enquiries: [makeItem()], nextCursor: "1784.enq_1" }), {
        status: 200,
      }),
    );
    authFetch.mockRejectedValueOnce(
      Object.assign(new Error("boom"), {
        toString: () => "(FiberFailure) AuthExpiredError: session gone",
      }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("clears the inbox and says so when the next page is refused", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ enquiries: [makeItem()], nextCursor: "1784.enq_1" }), {
        status: 200,
      }),
    );
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.queryByText("Blue Roses")).not.toBeInTheDocument();
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it("calls fetchEnquiries (authFetch GET) when the store is empty", async () => {
    const EnquiriesView = await importComponent();
    // Store is empty (reset in beforeEach). The container should call authFetch
    // with a GET to the enquiries endpoint.
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ enquiries: [makeItem()] }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    const [url] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/enquiries$/);
    expect(await screen.findByText("Blue Roses")).toBeInTheDocument();
  });

  it("offers the detail-column placeholder until an enquiry is picked", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    await screen.findByText("Blue Roses");
    expect(screen.getByText(/pick an enquiry/i)).toBeInTheDocument();
  });

  // A draft belongs to ONE enquiry. Side by side you can click another row
  // mid-reply without going Back, which keeps the thread's `Show` truthy — an
  // unkeyed one would hand vendor A's half-typed reply to vendor B.
  it("gives a freshly selected enquiry an empty send box", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem(),
      makeItem({ id: "enq_2", vendorName: "Southbank Strings" }),
    ]);
    authFetch.mockImplementation(
      () => new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "pricing note meant for Blue Roses" } });
    expect((draft as HTMLTextAreaElement).value).toBe("pricing note meant for Blue Roses");

    fireEvent.click(screen.getByRole("button", { name: /Southbank Strings/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Southbank Strings/ })).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
    expect((screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement).value).toBe("");
  });

  // Same root cause as the draft: the resource yields its previous value while
  // the new enquiry's fetch is in flight, so the messages have to be checked
  // against the open enquiry rather than rendered on trust.
  it("never shows the previous enquiry's messages while the next one loads", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem(),
      makeItem({ id: "enq_2", vendorName: "Southbank Strings" }),
    ]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [makeMessage({ body: "BLUE-ROSES-ONLY" })] }), {
        status: 200,
      }),
    );
    // The second thread's fetch never settles, so the loading window stays open
    // for the assertion — no timers involved.
    authFetch.mockImplementationOnce(() => new Promise(() => {}));
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    expect(await screen.findByText("BLUE-ROSES-ONLY")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Southbank Strings/ }));
    await screen.findByText(/loading messages/i);
    expect(screen.queryByText("BLUE-ROSES-ONLY")).not.toBeInTheDocument();
  });

  // A selection the refreshed list no longer contains resolves to the
  // placeholder, not to a thread with no subject.
  it("falls back to the placeholder when the open enquiry leaves the list", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation(
      () => new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    await screen.findByText(/Enquiries aren't end-to-end encrypted/i);

    setCachedEnquiries("wed_1", []);
    await waitFor(() => expect(screen.getByText(/pick an enquiry/i)).toBeInTheDocument());
    expect(screen.queryByText(/Enquiries aren't end-to-end encrypted/i)).not.toBeInTheDocument();
  });

  // The inbox stays mounted throughout a reply, so the post-send refresh has to
  // reach the signal it is subscribed to; a write to a fresh cache entry would
  // leave the row showing its pre-reply state. The refresh is a local upsert,
  // and the server's reply path sets only `lastMessageAt` + `updatedAt`, so the
  // observable is the row's timestamp, not its status.
  it("refreshes the inbox row through the live signal after a reply", async () => {
    const EnquiriesView = await importComponent();
    // Relative to now, so "then" and "today" can never format alike.
    const lastYear = Date.now() - 200 * 86_400_000;
    setCachedEnquiries("wed_1", [makeItem({ lastMessageAt: lastYear })]);
    // 1: thread messages. 2: POST reply. Everything after: thread refetch.
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    );
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: makeMessage() }), { status: 200 }),
    );
    authFetch.mockImplementation(
      () => new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByText(shortDate(lastYear))).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Sounds good, please send a quote." } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    // The still-mounted inbox re-renders, so the update reached the signal it
    // subscribes to rather than an orphaned one.
    expect(await screen.findByText(shortDate(Date.now()))).toBeInTheDocument();
    expect(screen.queryByText(shortDate(lastYear))).not.toBeInTheDocument();
  });

  // The row is derived locally, so replying must not cost a list-sized read. Pinned because the regression is invisible — a reinstated
  // refetch would leave every assertion above still passing.
  it("does not refetch the whole inbox to send a reply", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation((url: string) =>
      url.includes("/messages") || url.includes("/reply")
        ? new Response(JSON.stringify({ messages: [], message: makeMessage() }), { status: 200 })
        : new Response(JSON.stringify({ enquiries: [makeItem()] }), { status: 200 }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Thanks!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await screen.findByText(shortDate(Date.now()));

    const listReads = authFetch.mock.calls.filter(
      ([url]: unknown[]) => !String(url).includes("/messages") && !String(url).includes("/reply"),
    );
    expect(listReads).toHaveLength(0);
  });

  // The reply's own response carries the message, so the thread shows it
  // without reading the whole thread again.
  it("shows a sent reply without re-reading the thread", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const earlier = makeMessage({ id: "msg_old", body: "We have your date free." });
    const sent = makeMessage({
      id: "msg_new",
      senderProfileId: "p_me",
      body: "Wonderful, please send a quote.",
    });
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ message: sent }), { status: 201 })
        : new Response(JSON.stringify({ messages: [earlier] }), { status: 200 }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    await screen.findByText("We have your date free.");
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Wonderful, please send a quote." } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    const reply = await screen.findByText("Wonderful, please send a quote.");
    const earlierMessage = screen.getByText("We have your date free.");
    // The store keeps the thread newest first, as the API lists it; the
    // thread reads oldest first, so the reply lands under the earlier message.
    expect(
      earlierMessage.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const threadReads = authFetch.mock.calls.filter(
      ([url, init]: unknown[]) =>
        String(url).endsWith("/messages") && (init as RequestInit | undefined)?.method !== "POST",
    );
    expect(threadReads).toHaveLength(1);
  });

  it("reads the thread again when a reply lands before the thread has loaded", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const sent = makeMessage({ id: "msg_new", senderProfileId: "p_me", body: "Hello!" });
    let threadReads = 0;
    authFetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Promise.resolve(new Response(JSON.stringify({ message: sent }), { status: 201 }));
      }
      threadReads += 1;
      // The first read never answers: the thread is still loading when the
      // reply comes back, so there is no loaded thread to put it in.
      if (threadReads === 1) return new Promise<Response>(() => {});
      return Promise.resolve(new Response(JSON.stringify({ messages: [sent] }), { status: 200 }));
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Hello!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() => expect(threadReads).toBe(2));
    expect(await screen.findByText("Hello!")).toBeInTheDocument();
  });

  it("shows the thread loading while it is read again after a reply", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const sent = makeMessage({ id: "msg_new", senderProfileId: "p_me", body: "Still free?" });
    let threadReads = 0;
    let releaseReread: (res: Response) => void = () => {};
    authFetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Promise.resolve(new Response(JSON.stringify({ message: sent }), { status: 201 }));
      }
      threadReads += 1;
      return threadReads === 1
        ? Promise.resolve(
            new Response(JSON.stringify({ error: "vendor_chat_unavailable" }), { status: 503 }),
          )
        : new Promise<Response>((resolve) => (releaseReread = resolve));
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    await screen.findByText(/Messaging is temporarily unavailable/);
    expect(screen.queryByText(/loading messages/i)).not.toBeInTheDocument();
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Still free?" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    // The re-read is out: the thread says it is loading, not the old failure.
    await waitFor(() => expect(threadReads).toBe(2));
    expect(await screen.findByText(/loading messages/i)).toBeInTheDocument();
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();

    releaseReread(new Response(JSON.stringify({ messages: [sent] }), { status: 200 }));
    expect(await screen.findByText("Still free?")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/loading messages/i)).not.toBeInTheDocument());
  });

  // The reply has already gone through when the failed thread is read again,
  // so a throw would report a sent message as unsent.
  it("takes a reply in a thread whose messages failed to load, and reads the thread again", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const sent = makeMessage({
      id: "msg_new",
      senderProfileId: "p_me",
      body: "Are you free in June?",
    });
    let threadReads = 0;
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ message: sent }), { status: 201 });
      }
      threadReads += 1;
      return threadReads === 1
        ? new Response(JSON.stringify({ error: "vendor_chat_unavailable" }), { status: 503 })
        : new Response(JSON.stringify({ messages: [sent] }), { status: 200 });
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    await screen.findByText(/Messaging is temporarily unavailable/);
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Are you free in June?" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    expect(await screen.findByText("Are you free in June?")).toBeInTheDocument();
    expect(threadReads).toBe(2);
    expect(toast.error).not.toHaveBeenCalled();
    // A vendor chat that is down is not an expired session.
    expect(redirectToLogin).not.toHaveBeenCalled();
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();
  });

  // A resource keeps its last error until the next load settles, so the first
  // vendor's failure would sit under the second vendor's name while it loads.
  it("keeps one vendor's failed read out of the next thread while it loads", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem(),
      makeItem({ id: "enq_2", vendorName: "Southbank Strings" }),
    ]);
    let releaseSecond: (res: Response) => void = () => {};
    authFetch.mockImplementation((url: string) =>
      String(url).includes("/enq_1/")
        ? Promise.resolve(
            new Response(JSON.stringify({ error: "vendor_chat_unavailable" }), { status: 503 }),
          )
        : new Promise<Response>((resolve) => (releaseSecond = resolve)),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    await screen.findByText(/Messaging is temporarily unavailable/);

    fireEvent.click(screen.getByRole("button", { name: /Southbank Strings/ }));
    await screen.findByText(/loading messages/i);
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();

    releaseSecond(
      new Response(JSON.stringify({ messages: [makeMessage({ body: "SOUTHBANK-ONLY" })] }), {
        status: 200,
      }),
    );
    expect(await screen.findByText("SOUTHBANK-ONLY")).toBeInTheDocument();
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();
  });

  it("does not re-read a thread the organiser left while the reply was in flight", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem({ id: "enq_1", vendorName: "Blue Roses" }),
      makeItem({ id: "enq_2", vendorName: "Green Cakes", lastMessageAt: Date.now() - 1000 }),
    ]);
    let releaseReply: (res: Response) => void = () => {};
    const reads: string[] = [];
    authFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Promise<Response>((resolve) => (releaseReply = resolve));
      }
      reads.push(String(url));
      return Promise.resolve(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Hello!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Green Cakes/ }));
    await waitFor(() => expect(reads.some((u) => u.includes("enq_2"))).toBe(true));

    releaseReply(
      new Response(JSON.stringify({ message: makeMessage({ body: "Hello!" }) }), { status: 201 }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reads.filter((u) => u.includes("enq_2"))).toHaveLength(1);
    expect(reads.filter((u) => u.includes("enq_1"))).toHaveLength(1);
  });

  // The master-detail contract: opening a thread no longer UNMOUNTS the inbox.
  // On a wide panel the two sit side by side; on a narrow one the inbox is
  // hidden with `@max-3xl/enquiries:hidden`, which happy-dom never applies — so
  // here we can assert the row survived, and that it is marked as the open one.
  it("keeps the inbox mounted, and marked, while a thread is open", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByText("Blue Roses"));
    await screen.findByText(/Enquiries aren't end-to-end encrypted/i);
    const row = screen.getByRole("button", { name: /Blue Roses/ });
    expect(row).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-current", "true");
  });

  // Renamed from "clicking Back returns to the inbox": the inbox row now
  // survives the thread either way, so its mere presence proves nothing. What
  // Back actually does is clear the selection — observable as the unmarked row
  // and the returned placeholder.
  it("clicking Back clears the selection and unmarks the row", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByText("Blue Roses"));
    // Wait for thread to render.
    await screen.findByText(/Enquiries aren't end-to-end encrypted/i);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    // Thread closed, row no longer the open one, detail column back to its
    // placeholder.
    expect(screen.queryByText(/Enquiries aren't end-to-end encrypted/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Blue Roses/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByText(/pick an enquiry/i)).toBeInTheDocument();
  });
});

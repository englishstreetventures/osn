import { AuthExpiredError } from "@shared/rp-auth";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import type { EnquiryListItem, EnquiryMessage } from "../../src/lib/enquiries-store";
import { __resetEnquiriesCache, setCachedEnquiries } from "../../src/lib/enquiries-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";

const authFetch = vi.fn();
const activeProfileId = vi.fn(() => "p_me");

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId }),
}));

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const redirectToLogin = vi.hoisted(() => vi.fn());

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
  zapChatId: "chat_1",
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "open",
  createdBy: "p_me",
  quotedMinor: null,
  lastMessageAt: epochMilliseconds(),
  createdAt: epochMilliseconds(),
  updatedAt: epochMilliseconds(),
  vendorName: "Blue Roses",
  category: "florals",
  ...over,
});

const shortDate = (ms: number): string =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(ms);

const makeMessage = (over: Partial<EnquiryMessage> = {}): EnquiryMessage => ({
  id: "msg_1",
  side: "vendor",
  mine: false,
  senderName: "Priya Raman",
  body: "Hello, we would love to work with you!",
  createdAt: epochMilliseconds(),
  ...over,
});

beforeEach(() => {
  __resetEnquiriesCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  vi.mocked(toast.error).mockClear();
  redirectToLogin.mockReset();
  authFetch.mockReset();
  activeProfileId.mockReturnValue("p_me");
});

afterEach(() => {
  cleanup();
});

async function importComponent() {
  const { default: EnquiriesView } = await import("../../src/components/EnquiriesView");
  return EnquiriesView;
}

async function afterLateAnswer(res: Response, land: (res: Response) => void) {
  const read = res.json.bind(res);
  const parsed = new Promise<void>((done) => {
    res.json = () => read().finally(done);
  });
  land(res);
  await parsed;
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe("EnquiriesView", () => {
  it("renders inbox rows from the pre-seeded store", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByText("Blue Roses")).toBeInTheDocument();
  });

  it("redirects to sign-in when the initial load fails with an expiry", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockRejectedValue(new AuthExpiredError());

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
  });

  it("sends an organiser whose session has expired to sign in from a thread", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockRejectedValue(new AuthExpiredError());

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(String(authFetch.mock.calls[0]![0])).toMatch(/\/enquiries\/enq_1\/messages$/);
  });

  it("shows that it is loading, then an empty inbox once the read answers", async () => {
    const EnquiriesView = await importComponent();
    let answer: (res: Response) => void = () => {};
    authFetch.mockReturnValue(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByRole("status")).toHaveTextContent("Loading enquiries…");
    expect(screen.queryByText("No enquiries yet")).not.toBeInTheDocument();
    answer(new Response(JSON.stringify({ enquiries: [], nextCursor: null })));
    expect(await screen.findByText("No enquiries yet")).toBeInTheDocument();
    expect(screen.queryByText("Loading enquiries…")).not.toBeInTheDocument();
  });

  it("says the inbox could not be read, and not that it is empty", async () => {
    const EnquiriesView = await importComponent();
    authFetch.mockRejectedValue(new Error("network down"));
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load your enquiries. Refresh to try again.",
    );
    expect(screen.queryByText("No enquiries yet")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading enquiries…")).not.toBeInTheDocument();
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
    authFetch.mockRejectedValueOnce(new AuthExpiredError());
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ["has expired", () => Promise.reject(new AuthExpiredError())],
    [
      "is refused",
      () =>
        Promise.resolve(new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })),
    ],
  ] as const)(
    "sends an organiser whose session %s to sign in from a reply, with no toast",
    async (_label, reply) => {
      const EnquiriesView = await importComponent();
      setCachedEnquiries("wed_1", [makeItem()]);
      authFetch.mockImplementation((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? reply()
          : Promise.resolve(new Response(JSON.stringify({ messages: [], ended: false }))),
      );
      render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
      fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
      const draft = await screen.findByPlaceholderText(/write a reply/i);
      fireEvent.input(draft, { target: { value: "Thanks!" } });
      fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

      await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled());
      expect(toast.error).not.toHaveBeenCalled();
      expect(draft).toHaveValue("Thanks!");
    },
  );

  const signedOut = [
    ["has expired", () => Promise.reject(new AuthExpiredError())],
    [
      "is refused",
      () =>
        Promise.resolve(new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })),
    ],
  ] as const;

  it.each([
    [...signedOut[0], 2],
    [...signedOut[1], 3],
  ])(
    "sends to sign in from both Add to budget and the page's budget read when the session %s",
    async (_label, read, redirects) => {
      const EnquiriesView = await importComponent();
      __resetBudgetCache();
      setCachedEnquiries("wed_1", [makeItem({ quotedMinor: 480_000 })]);
      let answer: () => void = () => {};
      authFetch.mockImplementation((url: string) =>
        url.endsWith("/budget")
          ? new Promise<Response>((resolve, reject) => {
              answer = () => void read().then(resolve, reject);
            })
          : Promise.resolve(new Response(JSON.stringify({ messages: [], ended: false }))),
      );
      render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
      fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Add to budget" }));
      answer();

      await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(redirects));
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it.each(signedOut)(
    "sends to sign in from Add to budget's write when the session %s",
    async (_label, write) => {
      const EnquiriesView = await importComponent();
      setCachedEnquiries("wed_1", [makeItem({ quotedMinor: 480_000 })]);
      authFetch.mockImplementation((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? write()
          : Promise.resolve(new Response(JSON.stringify({ messages: [], ended: false }))),
      );
      render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
      fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Add to budget" }));

      await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
      await screen.findByRole("button", { name: "Add to budget" });
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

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

  it("gives a freshly selected enquiry an empty send box", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem(),
      makeItem({ id: "enq_2", vendorName: "Southbank Strings" }),
    ]);
    authFetch.mockImplementation(
      () => new Response(JSON.stringify({ messages: [], ended: false }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "pricing note meant for Blue Roses" } });
    expect((draft as HTMLTextAreaElement).value).toBe("pricing note meant for Blue Roses");

    fireEvent.click(screen.getByRole("button", { name: /^Southbank Strings/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Southbank Strings/ })).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
    expect((screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement).value).toBe("");
  });

  it("never shows the previous enquiry's messages while the next one loads", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem(),
      makeItem({ id: "enq_2", vendorName: "Southbank Strings" }),
    ]);
    authFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ messages: [makeMessage({ body: "BLUE-ROSES-ONLY" })], ended: false }),
        {
          status: 200,
        },
      ),
    );
    authFetch.mockImplementationOnce(() => new Promise(() => {}));
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    expect(await screen.findByText("BLUE-ROSES-ONLY")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Southbank Strings/ }));
    await screen.findByText(/loading messages/i);
    expect(screen.queryByText("BLUE-ROSES-ONLY")).not.toBeInTheDocument();
  });

  it("falls back to the placeholder when the open enquiry leaves the list", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation(
      () => new Response(JSON.stringify({ messages: [], ended: false }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText(
      "Enquiries aren't end-to-end encrypted. Cire can read these messages to keep the marketplace safe — please don't share passwords or card details.",
    );

    setCachedEnquiries("wed_1", []);
    await waitFor(() => expect(screen.getByText(/pick an enquiry/i)).toBeInTheDocument());
    expect(screen.queryByText(/Enquiries aren't end-to-end encrypted/i)).not.toBeInTheDocument();
  });

  it("refreshes the inbox row through the live signal after a reply", async () => {
    const EnquiriesView = await importComponent();
    const lastYear = epochMilliseconds() - 200 * 86_400_000;
    setCachedEnquiries("wed_1", [makeItem({ lastMessageAt: lastYear })]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [], ended: false }), { status: 200 }),
    );
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: makeMessage() }), { status: 200 }),
    );
    authFetch.mockImplementation(
      () => new Response(JSON.stringify({ messages: [], ended: false }), { status: 200 }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    expect(await screen.findByText(shortDate(lastYear))).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Sounds good, please send a quote." } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    expect(await screen.findByText(shortDate(epochMilliseconds()))).toBeInTheDocument();
    expect(screen.queryByText(shortDate(lastYear))).not.toBeInTheDocument();
  });

  it("does not refetch the whole inbox to send a reply", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation((url: string) =>
      url.includes("/messages") || url.includes("/reply")
        ? new Response(JSON.stringify({ messages: [], ended: false, message: makeMessage() }), {
            status: 200,
          })
        : new Response(JSON.stringify({ enquiries: [makeItem()] }), { status: 200 }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Thanks!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await screen.findByText(shortDate(epochMilliseconds()));

    const listReads = authFetch.mock.calls.filter(
      ([url]: unknown[]) => !String(url).includes("/messages") && !String(url).includes("/reply"),
    );
    expect(listReads).toHaveLength(0);
  });

  it("shows a sent reply without re-reading the thread", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const earlier = makeMessage({
      id: "msg_old",
      body: "We have your date free.",
      createdAt: epochMilliseconds() - 1000,
    });
    const sent = makeMessage({
      id: "msg_new",
      side: "couple",
      mine: true,
      senderName: null,
      body: "Wonderful, please send a quote.",
      createdAt: epochMilliseconds(),
    });
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ message: sent }), { status: 201 })
        : new Response(JSON.stringify({ messages: [earlier], ended: false }), { status: 200 }),
    );

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText("We have your date free.");
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Wonderful, please send a quote." } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    const reply = await screen.findByText("Wonderful, please send a quote.");
    const earlierMessage = screen.getByText("We have your date free.");
    expect(
      earlierMessage.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const threadReads = authFetch.mock.calls.filter(
      ([url, init]: unknown[]) =>
        String(url).endsWith("/messages") && (init as RequestInit | undefined)?.method !== "POST",
    );
    expect(threadReads).toHaveLength(1);
  });

  it("reads a conversation that has ended as one, with nothing to announce", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation(async () => Response.json({ messages: [], ended: true }));
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    expect(await screen.findByText(/^This conversation has ended because/)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/write a reply/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ends the conversation on screen, aloud, when a reply is refused because it has", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json({ error: "conversation_ended" }, { status: 409 })
        : Response.json({ messages: [makeMessage({ body: "We are free." })], ended: false }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText("We are free.");
    const box = screen.getByPlaceholderText(/write a reply/i);
    box.focus();
    fireEvent.input(box, { target: { value: "Lovely!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/^This conversation has ended because/);
    expect(screen.queryByText("We are free.")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/write a reply/i)).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(alert.closest("[data-thread-line]")));
  });

  it("keeps the words, and says the first message still waits, when a reply is refused because it does", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    let opened = false;
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ messages: [], ended: false });
      return opened
        ? Response.json({ message: makeMessage({ id: "msg_2", body: "Lovely!" }) }, { status: 201 })
        : Response.json({ error: "awaiting_vendor" }, { status: 409 });
    });
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const box = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(box, { target: { value: "Lovely!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your message hasn't reached Blue Roses yet. You can write again once it has.",
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(/write a reply/i)).toHaveValue("Lovely!");

    opened = true;
    await waitFor(() => expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the words when a reply is refused for a reason that can pass", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json({ error: "vendor_chat_unavailable" }, { status: 503 })
        : Response.json({ messages: [makeMessage()], ended: false }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const box = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(box, { target: { value: "Lovely!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(box).toHaveValue("Lovely!");
  });

  it("sends a reply again under the key it failed with, and draws the message the API held once", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const held = makeMessage({
      id: "msg_held",
      side: "couple",
      mine: true,
      senderName: null,
      body: "Lovely!",
    });
    const posted: unknown[] = [];
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ messages: [held], ended: false });
      posted.push(JSON.parse(String(init.body)));
      return posted.length === 1
        ? Response.json({ error: "vendor_chat_unavailable" }, { status: 503 })
        : Response.json({ message: held }, { status: 201 });
    });
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText("Lovely!");
    const box = screen.getByPlaceholderText(/write a reply/i);
    fireEvent.input(box, { target: { value: "Lovely!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(posted).toEqual([
      { message: "Lovely!", key: expect.any(String) },
      { message: "Lovely!", key: expect.any(String) },
    ]);
    expect(posted[1]).toEqual(posted[0]);
    expect(document.querySelectorAll('[data-message-id="msg_held"]')).toHaveLength(1);
  });

  it("keeps the open thread when an earlier enquiry's read lands after it", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem(),
      makeItem({ id: "enq_2", vendorName: "Southbank Strings" }),
    ]);
    let landFirst: (res: Response) => void = () => {};
    authFetch.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (landFirst = resolve)),
    );
    authFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ messages: [makeMessage({ body: "STRINGS-ONLY" })], ended: false }),
        {
          status: 200,
        },
      ),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Southbank Strings/ }));
    expect(await screen.findByText("STRINGS-ONLY")).toBeInTheDocument();

    await afterLateAnswer(
      new Response(
        JSON.stringify({ messages: [makeMessage({ body: "BLUE-ROSES-ONLY" })], ended: false }),
        {
          status: 200,
        },
      ),
      landFirst,
    );
    expect(screen.getByText("STRINGS-ONLY")).toBeInTheDocument();
    expect(screen.queryByText(/loading messages/i)).not.toBeInTheDocument();
  });

  it("reads the thread again when a reply lands before the thread has loaded", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const sent = makeMessage({
      id: "msg_new",
      side: "couple",
      mine: true,
      senderName: null,
      body: "Hello!",
    });
    let threadReads = 0;
    authFetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Promise.resolve(new Response(JSON.stringify({ message: sent }), { status: 201 }));
      }
      threadReads += 1;
      if (threadReads === 1) return new Promise<Response>(() => {});
      return Promise.resolve(
        new Response(JSON.stringify({ messages: [sent], ended: false }), { status: 200 }),
      );
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Hello!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() => expect(threadReads).toBe(2));
    expect(await screen.findByText("Hello!")).toBeInTheDocument();
  });

  it("shows the thread loading while it is read again after a reply", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const sent = makeMessage({
      id: "msg_new",
      side: "couple",
      mine: true,
      senderName: null,
      body: "Still free?",
    });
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
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText(/Messaging is temporarily unavailable/);
    expect(screen.queryByText(/loading messages/i)).not.toBeInTheDocument();
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Still free?" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() => expect(threadReads).toBe(2));
    expect(await screen.findByText(/loading messages/i)).toBeInTheDocument();
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();

    releaseReread(
      new Response(JSON.stringify({ messages: [sent], ended: false }), { status: 200 }),
    );
    expect(await screen.findByText("Still free?")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/loading messages/i)).not.toBeInTheDocument());
  });

  it("takes a reply in a thread whose messages failed to load, and reads the thread again", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    const sent = makeMessage({
      id: "msg_new",
      side: "couple",
      mine: true,
      senderName: null,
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
        : new Response(JSON.stringify({ messages: [sent], ended: false }), { status: 200 });
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText(/Messaging is temporarily unavailable/);
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Are you free in June?" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    expect(await screen.findByText("Are you free in June?")).toBeInTheDocument();
    expect(threadReads).toBe(2);
    expect(toast.error).not.toHaveBeenCalled();
    expect(redirectToLogin).not.toHaveBeenCalled();
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();
  });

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
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    await screen.findByText(/Messaging is temporarily unavailable/);

    fireEvent.click(screen.getByRole("button", { name: /^Southbank Strings/ }));
    await screen.findByText(/loading messages/i);
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();

    releaseSecond(
      new Response(
        JSON.stringify({ messages: [makeMessage({ body: "SOUTHBANK-ONLY" })], ended: false }),
        {
          status: 200,
        },
      ),
    );
    expect(await screen.findByText("SOUTHBANK-ONLY")).toBeInTheDocument();
    expect(screen.queryByText(/Messaging is temporarily unavailable/)).not.toBeInTheDocument();
  });

  it("does not re-read a thread the organiser left while the reply was in flight", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [
      makeItem({ id: "enq_1", vendorName: "Blue Roses" }),
      makeItem({
        id: "enq_2",
        vendorName: "Green Cakes",
        lastMessageAt: epochMilliseconds() - 1000,
      }),
    ]);
    let releaseReply: (res: Response) => void = () => {};
    const reads: string[] = [];
    authFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Promise<Response>((resolve) => (releaseReply = resolve));
      }
      reads.push(String(url));
      const messages = String(url).includes("enq_2")
        ? [makeMessage({ id: "msg_green", body: "GREEN-ONLY" })]
        : [];
      return Promise.resolve(new Response(JSON.stringify({ messages }), { status: 200 }));
    });

    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    const draft = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(draft, { target: { value: "Hello!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Green Cakes/ }));
    expect(await screen.findByText("GREEN-ONLY")).toBeInTheDocument();

    releaseReply(
      new Response(JSON.stringify({ message: makeMessage({ body: "Hello!" }) }), { status: 201 }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reads.filter((u) => u.includes("enq_2"))).toHaveLength(1);
    expect(reads.filter((u) => u.includes("enq_1"))).toHaveLength(1);
    expect(screen.getByText("GREEN-ONLY")).toBeInTheDocument();
  });

  it("keeps the inbox mounted, and marked, while a thread is open", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [], ended: false }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByText("Blue Roses"));
    await screen.findByText(/Enquiries aren't end-to-end encrypted/i);
    const row = screen.getByRole("button", { name: /^Blue Roses/ });
    expect(row).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("clicking Back clears the selection and unmarks the row", async () => {
    const EnquiriesView = await importComponent();
    setCachedEnquiries("wed_1", [makeItem()]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [], ended: false }), { status: 200 }),
    );
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
    fireEvent.click(await screen.findByText("Blue Roses"));
    await screen.findByText(/Enquiries aren't end-to-end encrypted/i);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.queryByText(/Enquiries aren't end-to-end encrypted/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Blue Roses/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByText(/pick an enquiry/i)).toBeInTheDocument();
  });
});

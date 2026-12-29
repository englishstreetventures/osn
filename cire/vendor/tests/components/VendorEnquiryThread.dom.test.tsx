import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import type { ComponentProps } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const mockAuthFetch = vi.fn();

vi.mock("@shared/rp-auth/solid", () => ({
  AuthProvider: (props: any) => props.children,
  useAuth: () => ({
    session: () => ({ profile: { id: "p-vendor" } }),
    authFetch: mockAuthFetch,
    logout: vi.fn(),
  }),
}));

const mockGetEnquiryMessages = vi.fn();
const mockReplyToEnquiry = vi.fn();
const mockSubmitQuote = vi.fn();
const mockFriendlyEnquiryError = vi.fn((...args: unknown[]) => {
  const err = args[0];
  return err instanceof Error ? err.message : String(err);
});

vi.mock("../../src/lib/enquiries-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/enquiries-store")>()),
  getEnquiryMessages: (...args: any[]) => mockGetEnquiryMessages(...args),
  replyToEnquiry: (...args: any[]) => mockReplyToEnquiry(...args),
  submitQuote: (...args: any[]) => mockSubmitQuote(...args),
  friendlyEnquiryError: (err: unknown) => mockFriendlyEnquiryError(err),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock("@shared/toast", () => ({
  toast: {
    success: (...args: any[]) => mockToastSuccess(...args),
    error: (...args: any[]) => mockToastError(...args),
  },
  Toaster: () => null,
}));

vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

import VendorEnquiryThread from "../../src/components/VendorEnquiryThread";
import {
  QuoteChanged,
  QuoteCurrencyChanged,
  type VendorEnquiryMessage,
} from "../../src/lib/enquiries-store";
import { haptic } from "../../src/lib/touch-feedback";

const KEY = /^[A-Za-z0-9_-]{1,64}$/;

const makeMessage = (overrides: Partial<VendorEnquiryMessage> = {}): VendorEnquiryMessage => ({
  id: "msg-1",
  side: "couple",
  mine: false,
  senderName: null,
  body: "Hello, are you available?",
  createdAt: epochMilliseconds() - 60_000,
  ...overrides,
});

const read = (...messages: VendorEnquiryMessage[]) => ({
  messages,
  ended: false,
  quotedMinor: null as number | null,
});

const quoted = () => ({
  enquiry: { id: "enq_1", status: "quoted", quotedMinor: 1500 },
  message: makeMessage({ id: "msg-quote", side: "vendor", mine: true, body: "Quote: A$15.00" }),
});

const Thread = (props: Partial<ComponentProps<typeof VendorEnquiryThread>>) => (
  <VendorEnquiryThread
    enquiryId="enq_1"
    routing="thread"
    emailed={false}
    currency="AUD"
    onBack={() => {}}
    {...props}
  />
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockAuthFetch.mockReset();
});

describe("VendorEnquiryThread", () => {
  it("renders the notice that enquiries are not end-to-end encrypted", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    render(() => <Thread />);
    await waitFor(() =>
      expect(screen.getByText(/Enquiries aren't end-to-end encrypted/i)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/cire can read these messages to keep the marketplace safe/i),
    ).toBeInTheDocument();
  });

  it("renders messages with correct data-mine attribute", async () => {
    const mine = makeMessage({ id: "msg-mine", side: "vendor", mine: true, body: "My reply" });
    const theirs = makeMessage({
      id: "msg-theirs",
      body: "Their message",
    });
    mockGetEnquiryMessages.mockResolvedValue(read(mine, theirs));

    render(() => <Thread />);

    await waitFor(() => expect(screen.getByText("My reply")).toBeInTheDocument());
    expect(screen.getByText("Their message")).toBeInTheDocument();

    const myBubble = screen.getByText("My reply").closest("[data-mine]");
    const theirBubble = screen.getByText("Their message").closest("[data-mine]");
    expect(myBubble?.getAttribute("data-mine")).toBe("true");
    expect(theirBubble?.getAttribute("data-mine")).toBe("false");
  });

  it("marks only the API's waiting message as not delivered", async () => {
    mockGetEnquiryMessages.mockResolvedValue(
      read(
        makeMessage({ id: "pending", body: "Are you free?" }),
        makeMessage({ id: "msg-2", side: "vendor", mine: true, body: "We are" }),
      ),
    );
    render(() => <Thread />);
    await waitFor(() => expect(screen.getByText("We are")).toBeInTheDocument());
    const row = (text: string) => screen.getByText(text).closest("[data-message-id]");
    expect(row("Are you free?")).toHaveTextContent(/not delivered yet/);
    expect(row("We are")).not.toHaveTextContent(/not delivered yet/);
  });

  it("draws no message while the first read is out", async () => {
    mockGetEnquiryMessages.mockReturnValue(new Promise(() => {}));
    render(() => <Thread />);
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
    expect(document.querySelector("[data-message-id]")).toBeNull();
  });

  it("adds the message the send returned without reading the thread again", async () => {
    const msg = makeMessage({ body: "First message" });
    mockGetEnquiryMessages.mockResolvedValue(read(msg));
    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-2", side: "vendor", mine: true, body: "Hello back!" }),
    );

    render(() => <Thread />);

    await waitFor(() => expect(screen.getByText("First message")).toBeInTheDocument());

    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Hello back!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() =>
      expect(mockReplyToEnquiry).toHaveBeenCalledWith(
        mockAuthFetch,
        "enq_1",
        "Hello back!",
        expect.stringMatching(KEY),
      ),
    );
    const sent = await waitFor(() => {
      const row = document.querySelector('[data-message-id="msg-2"]');
      expect(row).not.toBeNull();
      return row!;
    });
    expect(sent).toHaveTextContent("Hello back!");
    expect(sent.closest("[data-mine]")?.getAttribute("data-mine")).toBe("true");
    expect(screen.getByText("First message")).toBeInTheDocument();
    expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith("commit");
    expect(haptic).not.toHaveBeenCalledWith("reject");
  });

  it("reads the thread again when a send lands before the first read", async () => {
    mockGetEnquiryMessages
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(read(makeMessage({ id: "msg-2", body: "Sent early" })));
    mockReplyToEnquiry.mockResolvedValue(makeMessage({ id: "msg-2", body: "Sent early" }));
    render(() => <Thread />);
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Sent early" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Sent early")).toBeInTheDocument();
    expect(document.querySelectorAll('[data-message-id="msg-2"]')).toHaveLength(1);

    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-3", side: "vendor", mine: true, body: "Sent after" }),
    );
    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Sent after" },
    });
    await waitFor(() => expect(screen.getByRole("button", { name: /^send$/i })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(document.querySelector('[data-message-id="msg-3"]')).not.toBeNull());
    expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2);
  });

  it("reads the thread again when a reply is sent after the first read failed", async () => {
    mockGetEnquiryMessages
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(
        read(
          makeMessage({ id: "msg-1", body: "First message" }),
          makeMessage({ id: "msg-2", side: "vendor", mine: true, body: "Hello back!" }),
        ),
      );
    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-2", side: "vendor", mine: true, body: "Hello back!" }),
    );
    render(() => <Thread />);
    expect(await screen.findByText("Could not load messages. Please refresh.")).toBeInTheDocument();

    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Hello back!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("First message")).toBeInTheDocument();
    expect(document.querySelectorAll('[data-message-id="msg-2"]')).toHaveLength(1);
    expect(screen.queryByText("Could not load messages. Please refresh.")).not.toBeInTheDocument();
  });

  it("adds the quote the answer holds without reading the thread again", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read(makeMessage({ body: "First message" })));
    mockSubmitQuote.mockResolvedValue(quoted());
    render(() => <Thread />);
    await screen.findByText("First message");
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));
    const row = (await screen.findByText("Quote: A$15.00")).closest("li")!;
    expect(row).toHaveAttribute("data-mine", "true");
    expect(row).toHaveAccessibleName(/^You wrote at .*: Quote: A\$15\.00$/);
    expect(screen.getByText("First message")).toBeInTheDocument();
    expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(1);
  });

  it.each([
    { why: "the first read failed", first: () => Promise.reject(new Error("offline")), answer: {} },
    {
      why: "the answer holds no message",
      first: () => Promise.resolve(read(makeMessage({ body: "First message" }))),
      answer: { message: null },
    },
  ])("reads the thread again after a quote when $why", async ({ first, answer }) => {
    mockGetEnquiryMessages
      .mockImplementationOnce(first)
      .mockResolvedValueOnce(read(quoted().message, makeMessage({ body: "First message" })));
    mockSubmitQuote.mockResolvedValue({ ...quoted(), ...answer });
    render(() => <Thread />);
    await waitFor(() => expect(screen.queryByText("Loading messages…")).toBeNull());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));
    expect(await screen.findByText("Quote: A$15.00")).toBeInTheDocument();
    expect(screen.getByText("First message")).toBeInTheDocument();
    expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2);
  });

  describe("a quote a colleague's has just moved under", () => {
    const quoteUnder = async (first: ReturnType<typeof read>) => {
      let land: (thread: ReturnType<typeof read>) => void = () => {};
      mockGetEnquiryMessages
        .mockResolvedValueOnce(first)
        .mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
      mockSubmitQuote.mockRejectedValue(new QuoteChanged(90_000, "AUD"));
      render(() => <Thread />);
      await waitFor(() => expect(screen.queryByText("Loading messages…")).toBeNull());
      const amount = screen.getByLabelText(/quote amount/i);
      fireEvent.input(amount, { target: { value: "15" } });
      fireEvent.input(screen.getByLabelText(/note/i), { target: { value: "Includes setup" } });
      await waitFor(() => expect(screen.getByRole("button", { name: "Send quote" })).toBeEnabled());
      fireEvent.click(screen.getByRole("button", { name: "Send quote" }));
      await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
      return { amount, land };
    };

    it("says so on the form, keeps what was typed and brings the colleague's into the thread", async () => {
      const { amount, land } = await quoteUnder(read(makeMessage({ body: "First message" })));
      await waitFor(() => expect(amount).toHaveAccessibleDescription(/quote_changed/));
      expect(amount).toHaveValue(15);
      expect(screen.getByLabelText(/note/i)).toHaveValue("Includes setup");
      expect(haptic).toHaveBeenCalledWith("reject");
      expect(screen.getByText("First message")).toBeInTheDocument();
      land(
        read(
          makeMessage({
            id: "msg-2",
            side: "vendor",
            senderName: "Priya",
            body: "Quote: A$900.00",
          }),
          makeMessage({ body: "First message" }),
        ),
      );
      expect(await screen.findByText("Quote: A$900.00")).toBeInTheDocument();
      expect(amount).toHaveValue(15);
      expect(amount).toHaveAccessibleDescription(/quote_changed/);
    });

    it("keeps an empty thread's line while it is read again, and says so until it lands", async () => {
      const { land } = await quoteUnder(read());
      expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
      expect(screen.getByText("Your reply will start the thread.")).toBeInTheDocument();
      land(read());
      await waitFor(() => expect(screen.queryByText("Loading messages…")).toBeNull());
      expect(screen.getByText("Your reply will start the thread.")).toBeInTheDocument();
    });
  });

  it("disables send button when textarea is empty", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    render(() => <Thread />);
    await waitFor(() => expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /^send$/i })).not.toBeInTheDocument();
    const sendBtn = document.querySelector('button[aria-label="Send"]');
    expect(sendBtn).toBeDisabled();
    expect(sendBtn).toHaveAttribute("aria-hidden", "true");
  });

  it("says why a reply failed once, under the box, and keeps the words", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    mockReplyToEnquiry.mockRejectedValue(new Error("network error"));

    render(() => <Thread />);

    await waitFor(() => expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument());

    const textarea = screen.getByPlaceholderText(/write a reply/i);
    fireEvent.input(textarea, { target: { value: "My text" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    expect(await screen.findByText("network error")).toBeInTheDocument();
    expect(textarea).toHaveAccessibleDescription(/network error/);
    expect(mockToastError).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement).value).toBe(
      "My text",
    );
    expect(haptic).toHaveBeenCalledWith("reject");
    expect(haptic).not.toHaveBeenCalledWith("commit");
    mockReplyToEnquiry.mockResolvedValue(makeMessage({ id: "msg-2", body: "My text" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: /^send$/i }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(screen.queryByText("network error")).not.toBeInTheDocument());
  });

  it("sends a reply and a quote again under the key each failed with, and changed ones under a new one", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read(makeMessage()));
    mockReplyToEnquiry.mockRejectedValue(new Error("offline"));
    mockSubmitQuote.mockRejectedValue(new Error("offline"));
    render(() => <Thread />);
    const type = (box: HTMLElement, value: string) => fireEvent.input(box, { target: { value } });
    const press = async (name: RegExp, sent: ReturnType<typeof vi.fn>) => {
      const before = sent.mock.calls.length;
      await waitFor(() => expect(screen.getByRole("button", { name })).toBeEnabled());
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(sent).toHaveBeenCalledTimes(before + 1));
    };

    type(await screen.findByPlaceholderText(/write a reply/i), "We are free");
    await press(/^send$/i, mockReplyToEnquiry);
    await press(/^send$/i, mockReplyToEnquiry);
    const replyKeys = mockReplyToEnquiry.mock.calls.map((call) => call[3]);
    expect(replyKeys[0]).toMatch(KEY);
    expect(replyKeys[1]).toBe(replyKeys[0]);

    type(screen.getByLabelText(/quote amount/i), "15");
    await press(/^send quote$/i, mockSubmitQuote);
    await press(/^send quote$/i, mockSubmitQuote);
    type(screen.getByLabelText(/note/i), "Includes setup");
    await press(/^send quote$/i, mockSubmitQuote);
    type(screen.getByLabelText(/quote amount/i), "20");
    mockSubmitQuote.mockResolvedValue(quoted());
    await press(/^send quote$/i, mockSubmitQuote);
    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toHaveValue(null));
    type(screen.getByLabelText(/quote amount/i), "20");
    await press(/^send quote$/i, mockSubmitQuote);
    const [first, again, noted, dearer, next] = mockSubmitQuote.mock.calls.map(
      (call) => call[2].key,
    );
    expect(first).toMatch(KEY);
    expect(again).toBe(first);
    expect(new Set([replyKeys[0], first, noted, dearer, next]).size).toBe(5);
  });

  it.each([
    ["the refusal named, when the thread cannot be read again", null, 90_000],
    ["the thread shows, once it has been read again", 95_000, 95_000],
  ])(
    "sends with each quote the price it was shown: the thread's, its own once sent, and after a colleague's the one %s",
    async (_, reread, last) => {
      mockGetEnquiryMessages.mockResolvedValueOnce({ ...read(makeMessage()), quotedMinor: 70_000 });
      if (reread === null) mockGetEnquiryMessages.mockRejectedValueOnce(new Error("offline"));
      else {
        mockGetEnquiryMessages.mockResolvedValueOnce({
          ...read(makeMessage({ body: "Read again" })),
          quotedMinor: reread,
        });
      }
      mockSubmitQuote
        .mockResolvedValueOnce(quoted())
        .mockRejectedValueOnce(new QuoteChanged(90_000, "AUD"))
        .mockResolvedValue(quoted());
      render(() => <Thread />);
      await screen.findByText("Hello, are you available?");
      const amount = screen.getByLabelText(/quote amount/i);
      const button = () => screen.getByRole("button", { name: "Send quote" });
      const send = async (typed: string) => {
        const before = mockSubmitQuote.mock.calls.length;
        fireEvent.input(amount, { target: { value: typed } });
        await waitFor(() => expect(button()).toBeEnabled());
        fireEvent.click(button());
        await waitFor(() => expect(mockSubmitQuote).toHaveBeenCalledTimes(before + 1));
      };

      await send("15");
      await waitFor(() => expect(amount).toHaveValue(null));
      await send("20");
      await waitFor(() => expect(amount).toHaveAccessibleDescription(/quote_changed/));
      await screen.findByText(
        reread === null ? "Could not load messages. Please refresh." : "Read again",
      );
      await send("20");
      expect(mockSubmitQuote.mock.calls.map((call) => call[2].seenMinor)).toEqual([
        70_000,
        1500,
        last,
      ]);
      const [, refused, again] = mockSubmitQuote.mock.calls.map((call) => call[2].key);
      expect(again).not.toBe(refused);
    },
  );

  it("submits a quote in minor units", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    mockSubmitQuote.mockResolvedValue(quoted());

    render(() => <Thread />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() =>
      expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", {
        amountMinor: 1500,
        currency: "AUD",
        seenMinor: null,
        note: undefined,
        key: expect.stringMatching(KEY),
      }),
    );
    expect(mockToastSuccess).toHaveBeenCalledWith("Quote sent");
  });

  it("sends the optional note when provided", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    mockSubmitQuote.mockResolvedValue(quoted());

    render(() => <Thread />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "50" } });
    const noteInput = screen.getByLabelText(/note/i);
    fireEvent.input(noteInput, { target: { value: "Includes setup" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() =>
      expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", {
        amountMinor: 5000,
        currency: "AUD",
        seenMinor: null,
        note: "Includes setup",
        key: expect.stringMatching(KEY),
      }),
    );
  });

  it("describes the quote box with the formatted amount without naming it that", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    render(() => <Thread />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    const amount = screen.getByLabelText(/quote amount/i);
    fireEvent.input(amount, { target: { value: "1200" } });

    await waitFor(() => expect(amount).toHaveAccessibleDescription(/1,200/));
    expect(amount).toHaveAccessibleName("Quote amount (AUD)");
  });

  it("disables send quote button when amount is 0", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    render(() => <Thread />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: /send quote/i })).toBeDisabled();
  });

  it("disables send quote button when amount is empty", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    render(() => <Thread />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /send quote/i })).toBeDisabled();
  });

  describe("a quote in the wedding's currency", () => {
    const openIn = async (currency: string | undefined) => {
      mockGetEnquiryMessages.mockResolvedValue(read());
      render(() => <Thread currency={currency} />);
      return screen.findByLabelText<HTMLInputElement>(/^quote amount/i);
    };
    const type = (box: HTMLElement, value: string) => fireEvent.input(box, { target: { value } });
    const sendQuote = () => screen.getByRole("button", { name: /send quote/i });

    it.each([
      { currency: "JPY", typed: "50000", amountMinor: 50_000, shown: /^(¥|JPY\s)50,000$/ },
      { currency: "KWD", typed: "1.5", amountMinor: 1500, shown: /KWD\s1\.500/ },
    ])(
      "sends $typed $currency as $amountMinor minor units",
      async ({ currency, typed, amountMinor, shown }) => {
        mockSubmitQuote.mockResolvedValue(quoted());
        const box = await openIn(currency);
        expect(box).toHaveAccessibleName(`Quote amount (${currency})`);
        expect(document.body).not.toHaveTextContent("$");
        expect(box).toHaveAttribute("step", "any");
        expect(box).toHaveAttribute("min", "0");
        type(box, typed);
        await waitFor(() => expect(box).toHaveAccessibleDescription(shown));
        fireEvent.click(sendQuote());
        await waitFor(() =>
          expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", {
            amountMinor,
            currency,
            seenMinor: null,
            note: undefined,
            key: expect.stringMatching(KEY),
          }),
        );
      },
    );

    it("says why an amount below the smallest unit cannot be sent", async () => {
      const box = await openIn("JPY");
      type(box, "0.4");
      await waitFor(() => expect(box).toHaveValue(0.4));
      expect(box).not.toHaveAccessibleDescription();
      fireEvent.blur(box);
      await waitFor(() =>
        expect(box).toHaveAccessibleDescription(
          /Amounts between 0 and (¥|JPY\s)1 are not allowed\./,
        ),
      );
      expect(sendQuote()).toBeDisabled();

      type(box, "0.45");
      await waitFor(() => expect(box).not.toHaveAccessibleDescription());
    });

    it("sends no quote of nothing", async () => {
      const box = await openIn("AUD");
      type(box, "0");
      await waitFor(() => expect(box).toHaveValue(0));
      expect(sendQuote()).toBeDisabled();
      expect(box).not.toHaveAccessibleDescription();
    });

    it("takes the couple's new currency, empties the amount and keeps the note when the API refuses", async () => {
      mockSubmitQuote
        .mockRejectedValueOnce(new QuoteCurrencyChanged("JPY"))
        .mockResolvedValueOnce(quoted());
      const box = await openIn("AUD");
      type(box, "500");
      fireEvent.input(screen.getByLabelText(/note/i), { target: { value: "Includes setup" } });
      await waitFor(() => expect(sendQuote()).toBeEnabled());
      fireEvent.click(sendQuote());

      await waitFor(() => expect(box).toHaveAccessibleName("Quote amount (JPY)"));
      expect(box).toHaveValue(null);
      expect(box).toHaveAccessibleDescription("quote_currency_changed");
      expect(screen.getByLabelText(/note/i)).toHaveValue("Includes setup");
      expect(haptic).toHaveBeenCalledWith("reject");

      type(box, "50000");
      await waitFor(() => expect(sendQuote()).toBeEnabled());
      expect(box).toHaveAccessibleDescription(/^(¥|JPY\s)50,000$/);
      fireEvent.click(sendQuote());
      await waitFor(() =>
        expect(mockSubmitQuote).toHaveBeenLastCalledWith(mockAuthFetch, "enq_1", {
          amountMinor: 50_000,
          currency: "JPY",
          seenMinor: null,
          note: "Includes setup",
          key: expect.stringMatching(KEY),
        }),
      );
    });

    it("takes no amount while the API has not said the currency", async () => {
      const box = await openIn(undefined);
      expect(box).toHaveAccessibleName("Quote amount");
      expect(box).toBeDisabled();
      expect(box).toHaveAccessibleDescription("Refresh the page to send a quote.");
      expect(sendQuote()).toBeDisabled();
    });
  });

  it.each([
    { canReply: false, forms: 0 },
    { canReply: true, forms: 1 },
    { canReply: undefined, forms: 1 },
  ])("offers $forms of each form when canReply is $canReply", async ({ canReply, forms }) => {
    mockGetEnquiryMessages.mockResolvedValue(read(makeMessage()));
    render(() => <Thread canReply={canReply} />);
    expect(await screen.findByText("Hello, are you available?")).toBeInTheDocument();
    expect(screen.queryAllByPlaceholderText(/reply/i)).toHaveLength(forms);
    expect(screen.queryAllByRole("button", { name: "Send quote" })).toHaveLength(forms);
    expect(screen.queryAllByText(/^This conversation is still opening\./)).toHaveLength(1 - forms);
  });

  describe("whose words are whose", () => {
    const rowOf = (words: string) => screen.getByText(words).closest("li")!;
    const nameOver = (words: string) => rowOf(words).querySelector("[data-sender]");

    it("names a colleague, marks the reader's own reply after hers, and names nobody for the couple", async () => {
      mockGetEnquiryMessages.mockResolvedValue(
        read(
          makeMessage({
            id: "c",
            side: "vendor",
            mine: true,
            senderName: "Ana",
            body: "Mine",
            createdAt: epochMilliseconds(),
          }),
          makeMessage({
            id: "b",
            side: "vendor",
            senderName: "Priya Raman",
            body: "Hers",
            createdAt: epochMilliseconds() - 1000,
          }),
          makeMessage({ id: "a", body: "Theirs", createdAt: epochMilliseconds() - 2000 }),
        ),
      );
      render(() => <Thread />);
      expect(await screen.findByText("Hers")).toBeInTheDocument();
      expect(nameOver("Hers")).toHaveTextContent("Priya Raman");
      expect(rowOf("Hers")).toHaveAttribute("data-mine", "true");
      expect(rowOf("Hers")).toHaveAccessibleName(/^Priya Raman wrote at .*: Hers$/);
      expect(nameOver("Mine")).toHaveTextContent(/^You$/);
      expect(rowOf("Mine")).toHaveAccessibleName(/^You wrote at .*: Mine$/);
      expect(nameOver("Theirs")).toBeNull();
      expect(rowOf("Theirs")).toHaveAttribute("data-mine", "false");
      expect(rowOf("Theirs")).toHaveAccessibleName(/^They wrote at .*: Theirs$/);
    });

    it("says a colleague wrote it when there is no name, and that the reader wrote their own after it", async () => {
      mockGetEnquiryMessages.mockResolvedValue(
        read(
          makeMessage({
            id: "b",
            side: "vendor",
            mine: true,
            body: "Mine",
            createdAt: epochMilliseconds(),
          }),
          makeMessage({
            id: "a",
            side: "vendor",
            body: "Hers",
            createdAt: epochMilliseconds() - 1000,
          }),
        ),
      );
      render(() => <Thread />);
      expect(await screen.findByText("Hers")).toBeInTheDocument();
      expect(rowOf("Hers")).toHaveAttribute("data-mine", "true");
      expect(nameOver("Hers")).toHaveTextContent(/^A colleague$/);
      expect(rowOf("Hers")).toHaveAccessibleName(/^A colleague wrote at .*: Hers$/);
      expect(nameOver("Mine")).toHaveTextContent(/^You$/);
    });

    it("keeps what the reader wrote for the couple on the couple's side", async () => {
      mockGetEnquiryMessages.mockResolvedValue(
        read(makeMessage({ mine: true, body: "As a host" })),
      );
      render(() => <Thread />);
      expect(await screen.findByText("As a host")).toBeInTheDocument();
      expect(rowOf("As a host")).toHaveAttribute("data-mine", "false");
    });
  });

  describe("an enquiry with no conversation", () => {
    const waiting = makeMessage({ id: "pending", body: "Are you free?" });
    const OPENING = "This conversation is still opening.";
    const OPENING_AND_TOLD =
      "This conversation is still opening. We'll email you when you can reply.";

    it("says one sent by email cannot be answered here, and does not call it undelivered", async () => {
      mockGetEnquiryMessages.mockResolvedValue(read(waiting));
      render(() => <Thread canReply={false} routing="email" emailed />);
      expect(
        await screen.findByText("This enquiry goes out by email, so you can't reply to it here."),
      ).toBeInTheDocument();
      const row = (await screen.findByText("Are you free?")).closest("li");
      expect(row).not.toHaveTextContent(/not delivered yet/);
      expect(screen.queryByText(/still opening/)).not.toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/reply/i)).not.toBeInTheDocument();
      expect(mockAuthFetch).not.toHaveBeenCalled();
    });

    it("promises an email about one still opening when the inbox row says one will come", async () => {
      mockGetEnquiryMessages.mockResolvedValue(read(waiting));
      render(() => <Thread canReply={false} willEmail />);
      expect(await screen.findByText(OPENING_AND_TOLD)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Send quote" })).not.toBeInTheDocument();
      expect(mockAuthFetch).not.toHaveBeenCalled();
    });

    it.each([false, undefined])(
      "promises no email when the row's word is %s",
      async (willEmail) => {
        mockGetEnquiryMessages.mockResolvedValue(read(waiting));
        render(() => <Thread canReply={false} willEmail={willEmail} />);
        expect(await screen.findByText("Are you free?")).toBeInTheDocument();
        expect(screen.getByText(OPENING)).toBeInTheDocument();
      },
    );
  });

  describe("a conversation that has ended", () => {
    const ENDED =
      "This conversation has ended because the person who started it deleted their Musubi account.";
    const noForms = () => {
      expect(screen.queryByPlaceholderText(/reply/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Send quote" })).not.toBeInTheDocument();
      expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
    };

    it("says why, with no forms and no empty thread", async () => {
      mockGetEnquiryMessages.mockResolvedValue({ messages: [], ended: true });
      render(() => <Thread canReply />);
      expect(await screen.findByText(ENDED)).toBeInTheDocument();
      noForms();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByText(/still opening/)).not.toBeInTheDocument();
    });

    it("is announced when it ends as a reply is sent, and focus lands on the words", async () => {
      mockGetEnquiryMessages.mockResolvedValue(read(makeMessage()));
      mockReplyToEnquiry.mockRejectedValue(new Error("conversation_ended"));
      render(() => <Thread canReply />);
      const box = await screen.findByPlaceholderText(/write a reply/i);
      box.focus();
      fireEvent.input(box, { target: { value: "We are free" } });
      fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
      expect(await screen.findByRole("alert")).toHaveTextContent(ENDED);
      noForms();
      expect(document.querySelector("[data-message-id]")).toBeNull();
      expect(mockToastError).not.toHaveBeenCalled();
      expect(haptic).toHaveBeenCalledWith("reject");
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByText(ENDED).closest("[data-thread-line]")),
      );
    });

    it("is announced when it ends as a quote is sent", async () => {
      mockGetEnquiryMessages.mockResolvedValue(read(makeMessage()));
      mockSubmitQuote.mockRejectedValue(new Error("conversation_ended"));
      render(() => <Thread canReply />);
      fireEvent.input(await screen.findByLabelText(/quote amount/i), { target: { value: "15" } });
      fireEvent.click(screen.getByRole("button", { name: "Send quote" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(ENDED);
      noForms();
      expect(mockToastError).not.toHaveBeenCalled();
    });
  });

  it("calls onQuoted after a successful quote submission", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    mockSubmitQuote.mockResolvedValue(quoted());

    const onQuoted = vi.fn();
    render(() => <Thread onQuoted={onQuoted} />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() => expect(onQuoted).toHaveBeenCalledOnce());
  });

  it("says why a quote failed once, on the form, and keeps the amount", async () => {
    mockGetEnquiryMessages.mockResolvedValue(read());
    mockSubmitQuote.mockRejectedValue(new Error("quote_already_submitted"));

    render(() => <Thread />);

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    const amount = screen.getByLabelText(/quote amount/i);
    await waitFor(() => expect(amount).toHaveAccessibleDescription(/quote_already_submitted/));
    expect(mockToastError).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Send quote" })).toBeEnabled();
    expect(screen.getByLabelText(/quote amount/i)).toHaveValue(15);
  });

  it("shows an error state when message fetch fails", async () => {
    mockGetEnquiryMessages.mockRejectedValue(new Error("network error"));
    render(() => <Thread />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});

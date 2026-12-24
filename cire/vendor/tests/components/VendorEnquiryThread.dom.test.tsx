import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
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
import { QuoteCurrencyChanged } from "../../src/lib/enquiries-store";
import { haptic } from "../../src/lib/touch-feedback";

const makeMessage = (
  overrides: Partial<{
    id: string;
    senderProfileId: string;
    body: string;
    createdAt: number;
  }> = {},
) => ({
  id: "msg-1",
  senderProfileId: "p-couple",
  body: "Hello, are you available?",
  createdAt: Date.now() - 60_000,
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("VendorEnquiryThread", () => {
  it("renders the notice that enquiries are not end-to-end encrypted", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    await waitFor(() =>
      expect(screen.getByText(/Enquiries aren't end-to-end encrypted/i)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/cire can read these messages to keep the marketplace safe/i),
    ).toBeInTheDocument();
  });

  it("renders messages with correct data-mine attribute", async () => {
    const mine = makeMessage({ id: "msg-mine", senderProfileId: "p-vendor", body: "My reply" });
    const theirs = makeMessage({
      id: "msg-theirs",
      senderProfileId: "p-couple",
      body: "Their message",
    });
    mockGetEnquiryMessages.mockResolvedValue([mine, theirs]);

    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByText("My reply")).toBeInTheDocument());
    expect(screen.getByText("Their message")).toBeInTheDocument();

    const myBubble = screen.getByText("My reply").closest("[data-mine]");
    const theirBubble = screen.getByText("Their message").closest("[data-mine]");
    expect(myBubble?.getAttribute("data-mine")).toBe("true");
    expect(theirBubble?.getAttribute("data-mine")).toBe("false");
  });

  it("marks only the API's waiting message as not delivered", async () => {
    mockGetEnquiryMessages.mockResolvedValue([
      makeMessage({ id: "pending", senderProfileId: "p-couple", body: "Are you free?" }),
      makeMessage({ id: "msg-2", senderProfileId: "p-vendor", body: "We are" }),
    ]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    await waitFor(() => expect(screen.getByText("We are")).toBeInTheDocument());
    const row = (text: string) => screen.getByText(text).closest("[data-message-id]");
    expect(row("Are you free?")).toHaveTextContent(/not delivered yet/);
    expect(row("We are")).not.toHaveTextContent(/not delivered yet/);
  });

  it("draws no message while the first read is out", async () => {
    mockGetEnquiryMessages.mockReturnValue(new Promise(() => {}));
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
    expect(document.querySelector("[data-message-id]")).toBeNull();
  });

  it("adds the message the send returned without reading the thread again", async () => {
    const msg = makeMessage({ body: "First message" });
    mockGetEnquiryMessages.mockResolvedValue([msg]);
    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-2", senderProfileId: "p-vendor", body: "Hello back!" }),
    );

    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByText("First message")).toBeInTheDocument());

    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Hello back!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() =>
      expect(mockReplyToEnquiry).toHaveBeenCalledWith(mockAuthFetch, "enq_1", "Hello back!"),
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
      .mockResolvedValueOnce([makeMessage({ id: "msg-2", body: "Sent early" })]);
    mockReplyToEnquiry.mockResolvedValue(makeMessage({ id: "msg-2", body: "Sent early" }));
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Sent early" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Sent early")).toBeInTheDocument();
    expect(document.querySelectorAll('[data-message-id="msg-2"]')).toHaveLength(1);

    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-3", senderProfileId: "p-vendor", body: "Sent after" }),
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
      .mockResolvedValueOnce([
        makeMessage({ id: "msg-1", body: "First message" }),
        makeMessage({ id: "msg-2", senderProfileId: "p-vendor", body: "Hello back!" }),
      ]);
    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-2", senderProfileId: "p-vendor", body: "Hello back!" }),
    );
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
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

  it("keeps the thread on screen while it is read again after a quote", async () => {
    const msg = makeMessage({ body: "First message" });
    mockGetEnquiryMessages.mockResolvedValueOnce([msg]).mockReturnValueOnce(new Promise(() => {}));
    mockSubmitQuote.mockResolvedValue({ id: "enq_1", status: "quoted" });
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    await waitFor(() => expect(screen.getByText("First message")).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(screen.getByText("First message")).toBeInTheDocument();
  });

  it("shows it is loading while an empty thread is read again after a quote, and stops when it lands", async () => {
    let land: (messages: unknown[]) => void = () => {};
    mockGetEnquiryMessages
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    mockSubmitQuote.mockResolvedValue({ id: "enq_1", status: "quoted" });
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText("Loading messages…")).toBeNull());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();

    expect(screen.getByText("Your reply will start the thread.")).toBeInTheDocument();

    land([]);
    await waitFor(() => expect(screen.queryByText("Loading messages…")).toBeNull());
    expect(screen.getByText("Your reply will start the thread.")).toBeInTheDocument();
  });

  it("disables send button when textarea is empty", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    await waitFor(() => expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /^send$/i })).not.toBeInTheDocument();
    const sendBtn = document.querySelector('button[aria-label="Send"]');
    expect(sendBtn).toBeDisabled();
    expect(sendBtn).toHaveAttribute("aria-hidden", "true");
  });

  it("shows toast.error and preserves text on reply failure", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    mockReplyToEnquiry.mockRejectedValue(new Error("network error"));

    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument());

    const textarea = screen.getByPlaceholderText(/write a reply/i);
    fireEvent.input(textarea, { target: { value: "My text" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect((screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement).value).toBe(
      "My text",
    );
    expect(screen.getByText("network error")).toBeInTheDocument();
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

  it("submits a quote in minor units", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    mockSubmitQuote.mockResolvedValue({
      id: "enq_1",
      status: "quoted",
      quotedMinor: 1500,
      weddingId: "w1",
      directoryVendorId: "dv1",
      vendorId: "v1",
      zapChatId: null,
      createdBy: "p-couple",
      lastMessageAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      vendorName: "Acme",
      category: "florals",
      weddingName: "Alex & Sam",
    });

    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() =>
      expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", {
        amountMinor: 1500,
        currency: "AUD",
        note: undefined,
      }),
    );
    expect(mockToastSuccess).toHaveBeenCalledWith("Quote sent");
  });

  it("sends the optional note when provided", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    mockSubmitQuote.mockResolvedValue({
      id: "enq_1",
      status: "quoted",
      quotedMinor: 5000,
      weddingId: "w1",
      directoryVendorId: "dv1",
      vendorId: "v1",
      zapChatId: null,
      createdBy: "p-couple",
      lastMessageAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      vendorName: "Acme",
      category: "florals",
      weddingName: "Alex & Sam",
    });

    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "50" } });
    const noteInput = screen.getByLabelText(/note/i);
    fireEvent.input(noteInput, { target: { value: "Includes setup" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() =>
      expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", {
        amountMinor: 5000,
        currency: "AUD",
        note: "Includes setup",
      }),
    );
  });

  it("describes the quote box with the formatted amount without naming it that", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    const amount = screen.getByLabelText(/quote amount/i);
    fireEvent.input(amount, { target: { value: "1200" } });

    await waitFor(() => expect(amount).toHaveAccessibleDescription(/1,200/));
    expect(amount).toHaveAccessibleName("Quote amount (AUD)");
  });

  it("disables send quote button when amount is 0", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: /send quote/i })).toBeDisabled();
  });

  it("disables send quote button when amount is empty", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /send quote/i })).toBeDisabled();
  });

  describe("a quote in the wedding's currency", () => {
    const openIn = async (currency: string | undefined) => {
      mockGetEnquiryMessages.mockResolvedValue([]);
      render(() => (
        <VendorEnquiryThread
          enquiryId="enq_1"
          currency={currency}
          ownProfileId="p-vendor"
          onBack={() => {}}
        />
      ));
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
        mockSubmitQuote.mockResolvedValue({ id: "enq_1", status: "quoted" });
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
            note: undefined,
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
        .mockResolvedValueOnce({ id: "enq_1", status: "quoted" });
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
          note: "Includes setup",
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
    mockGetEnquiryMessages.mockResolvedValue([makeMessage()]);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        canReply={canReply}
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    expect(await screen.findByText("Hello, are you available?")).toBeInTheDocument();
    expect(screen.queryAllByPlaceholderText(/reply/i)).toHaveLength(forms);
    expect(screen.queryAllByRole("button", { name: "Send quote" })).toHaveLength(forms);
    expect(
      screen.queryAllByText("Only the person who claimed this listing can reply or send a quote."),
    ).toHaveLength(1 - forms);
  });

  it("calls onQuoted after a successful quote submission", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    mockSubmitQuote.mockResolvedValue({
      id: "enq_1",
      status: "quoted",
      quotedMinor: 1500,
      weddingId: "w1",
      directoryVendorId: "dv1",
      vendorId: "v1",
      zapChatId: null,
      createdBy: "p-couple",
      lastMessageAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      vendorName: "Acme",
      category: "florals",
      weddingName: "Alex & Sam",
    });

    const onQuoted = vi.fn();
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
        onQuoted={onQuoted}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() => expect(onQuoted).toHaveBeenCalledOnce());
  });

  it("shows toast.error on quote submission failure", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    mockSubmitQuote.mockRejectedValue(new Error("quote_already_submitted"));

    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Send quote" })).toBeEnabled();
    expect(screen.getByLabelText(/quote amount/i)).toHaveValue(15);
  });

  it("shows an error state when message fetch fails", async () => {
    mockGetEnquiryMessages.mockRejectedValue(new Error("network error"));
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        currency="AUD"
        ownProfileId="p-vendor"
        onBack={() => {}}
      />
    ));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});

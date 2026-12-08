// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockAuthFetch = vi.fn();

vi.mock("@shared/rp-auth/solid", () => ({
  AuthProvider: (props: any) => props.children,
  useAuth: () => ({
    session: () => ({ profile: { id: "p-vendor" } }),
    authFetch: mockAuthFetch,
    logout: vi.fn(),
  }),
}));

// Mutable mock functions so each test can configure them.
const mockGetEnquiryMessages = vi.fn();
const mockReplyToEnquiry = vi.fn();
const mockSubmitQuote = vi.fn();
const mockFriendlyEnquiryError = vi.fn((...args: unknown[]) => {
  const err = args[0];
  return err instanceof Error ? err.message : String(err);
});

vi.mock("../../src/lib/enquiries-store", () => ({
  getEnquiryMessages: (...args: any[]) => mockGetEnquiryMessages(...args),
  replyToEnquiry: (...args: any[]) => mockReplyToEnquiry(...args),
  submitQuote: (...args: any[]) => mockSubmitQuote(...args),
  friendlyEnquiryError: (err: unknown) => mockFriendlyEnquiryError(err),
}));

// Mock the toast package so we can verify toast calls without a real DOM toaster.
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
import { haptic } from "../../src/lib/touch-feedback";

// ── Test data ─────────────────────────────────────────────────────────────────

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

// ── Cleanup ───────────────────────────────────────────────────────────────────

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("VendorEnquiryThread", () => {
  // ── Privacy notice ────────────────────────────────────────────────────────

  it("renders the notice that enquiries are not end-to-end encrypted", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    await waitFor(() =>
      expect(screen.getByText(/Enquiries aren't end-to-end encrypted/i)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/cire can read these messages to keep the marketplace safe/i),
    ).toBeInTheDocument();
  });

  // ── Message bubbles ────────────────────────────────────────────────────────

  it("renders messages with correct data-mine attribute", async () => {
    const mine = makeMessage({ id: "msg-mine", senderProfileId: "p-vendor", body: "My reply" });
    const theirs = makeMessage({
      id: "msg-theirs",
      senderProfileId: "p-couple",
      body: "Their message",
    });
    mockGetEnquiryMessages.mockResolvedValue([mine, theirs]);

    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByText("My reply")).toBeInTheDocument());
    expect(screen.getByText("Their message")).toBeInTheDocument();

    // Find bubble wrappers by data-mine attribute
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
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    await waitFor(() => expect(screen.getByText("We are")).toBeInTheDocument());
    const row = (text: string) => screen.getByText(text).closest("[data-message-id]");
    expect(row("Are you free?")).toHaveTextContent(/not delivered yet/);
    expect(row("We are")).not.toHaveTextContent(/not delivered yet/);
  });

  it("draws no message while the first read is out", async () => {
    mockGetEnquiryMessages.mockReturnValue(new Promise(() => {}));
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
    expect(document.querySelector("[data-message-id]")).toBeNull();
  });

  // ── Reply box ─────────────────────────────────────────────────────────────

  it("adds the message the send returned without reading the thread again", async () => {
    const msg = makeMessage({ body: "First message" });
    mockGetEnquiryMessages.mockResolvedValue([msg]);
    mockReplyToEnquiry.mockResolvedValue(
      makeMessage({ id: "msg-2", senderProfileId: "p-vendor", body: "Hello back!" }),
    );

    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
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
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), {
      target: { value: "Sent early" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Sent early")).toBeInTheDocument();
  });

  it("keeps the thread on screen while it is read again after a quote", async () => {
    const msg = makeMessage({ body: "First message" });
    mockGetEnquiryMessages.mockResolvedValueOnce([msg]).mockReturnValueOnce(new Promise(() => {}));
    mockSubmitQuote.mockResolvedValue({ id: "enq_1", status: "quoted" });
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    await waitFor(() => expect(screen.getByText("First message")).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(screen.getByText("First message")).toBeInTheDocument();
  });

  it("shows it is loading while an empty thread is read again after a quote", async () => {
    mockGetEnquiryMessages.mockResolvedValueOnce([]).mockReturnValueOnce(new Promise(() => {}));
    mockSubmitQuote.mockResolvedValue({ id: "enq_1", status: "quoted" });
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText("Loading messages…")).toBeNull());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));
    await waitFor(() => expect(mockGetEnquiryMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Loading messages…")).toBeInTheDocument();
  });

  it("disables send button when textarea is empty", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    await waitFor(() => expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument());
    // Disabled and out of the accessibility tree while the box is blank, so
    // found by its label, not its role.
    expect(screen.queryByRole("button", { name: /^send$/i })).not.toBeInTheDocument();
    const sendBtn = document.querySelector('button[aria-label="Send"]');
    expect(sendBtn).toBeDisabled();
    expect(sendBtn).toHaveAttribute("aria-hidden", "true");
  });

  it("shows toast.error and preserves text on reply failure", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    mockReplyToEnquiry.mockRejectedValue(new Error("network error"));

    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument());

    const textarea = screen.getByPlaceholderText(/write a reply/i);
    fireEvent.input(textarea, { target: { value: "My text" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    // Text should still be present in textarea (not cleared on error)
    expect((screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement).value).toBe(
      "My text",
    );
    // The reason shows under the box until the next send goes through.
    expect(screen.getByText("network error")).toBeInTheDocument();
    expect(haptic).toHaveBeenCalledWith("reject");
    expect(haptic).not.toHaveBeenCalledWith("commit");
    mockReplyToEnquiry.mockResolvedValue(makeMessage({ id: "msg-2", body: "My text" }));
    // The box takes a send again once the failed one has settled.
    await waitFor(() =>
      expect((screen.getByRole("button", { name: /^send$/i }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(screen.queryByText("network error")).not.toBeInTheDocument());
  });

  // ── Quote form ─────────────────────────────────────────────────────────────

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
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() =>
      expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", 1500, undefined),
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
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "50" } });
    // By label, not by placeholder: `Field` mints the id and the `for`, so the
    // note box has a real accessible name now and the placeholder is free to be
    // an example rather than a stand-in label.
    const noteInput = screen.getByLabelText(/note/i);
    fireEvent.input(noteInput, { target: { value: "Includes setup" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() =>
      expect(mockSubmitQuote).toHaveBeenCalledWith(mockAuthFetch, "enq_1", 5000, "Includes setup"),
    );
  });

  it("describes the quote box with the formatted amount without naming it that", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    const amount = screen.getByLabelText(/quote amount/i);
    fireEvent.input(amount, { target: { value: "1200" } });

    // The running total is a *description*. It used to live inside the
    // `<label>`, which made it part of the input's accessible name — so the box
    // announced itself as "Quote amount $1,200.00" and re-announced the whole
    // thing on every keystroke.
    await waitFor(() => expect(amount).toHaveAccessibleDescription(/1,200/));
    expect(amount).toHaveAccessibleName(/^quote amount$/i);
  });

  it("disables send quote button when amount is 0", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());

    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: /send quote/i })).toBeDisabled();
  });

  it("disables send quote button when amount is empty", async () => {
    mockGetEnquiryMessages.mockResolvedValue([]);
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    // Default empty — button should be disabled
    expect(screen.getByRole("button", { name: /send quote/i })).toBeDisabled();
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
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));

    await waitFor(() => expect(screen.getByLabelText(/quote amount/i)).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/quote amount/i), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: /send quote/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
  });

  // ── Loading / error states ─────────────────────────────────────────────────

  it("shows an error state when message fetch fails", async () => {
    mockGetEnquiryMessages.mockRejectedValue(new Error("network error"));
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
    ));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});

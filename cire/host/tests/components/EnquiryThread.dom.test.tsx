import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import EnquiryThread from "../../src/components/EnquiryThread";
import type { EnquiryListItem, EnquiryMessage } from "../../src/lib/enquiries-store";
import { haptic } from "../../src/lib/touch-feedback";
import { chipLook } from "../test-support/chip-look";

const toastError = vi.fn();
vi.mock("@shared/toast", () => ({
  toast: { error: (m: string) => toastError(m) },
}));

vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

const enquiry = (o: Partial<EnquiryListItem> = {}): EnquiryListItem => ({
  id: "enq_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  vendorId: "v_1",
  zapChatId: null,
  status: "open",
  createdBy: "p_organiser",
  quotedMinor: 500000,
  lastMessageAt: Date.now(),
  createdAt: Date.now(),
  updatedAt: Date.now(),
  vendorName: "Blue Roses",
  category: "florals",
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  ...o,
});

const msg = (over: Partial<EnquiryMessage>): EnquiryMessage => ({
  id: "msg_1",
  senderProfileId: "p_organiser",
  body: "Hello vendor",
  createdAt: Date.now(),
  ...over,
});

const base = {
  enquiry: enquiry(),
  messages: [
    msg({ id: "msg_mine", senderProfileId: "p_organiser", body: "Hello vendor" }),
    msg({ id: "msg_theirs", senderProfileId: "p_vendor", body: "Hi there" }),
  ],
  loading: false,
  error: null,
  ownProfileId: "p_organiser",
  currency: "AUD",
  canEdit: true,
  onBack: vi.fn(),
  onSend: vi.fn().mockResolvedValue(undefined),
  inBudget: null,
  choice: null,
  busy: false,
  out: null,
  refusal: null,
  onAddToBudget: vi.fn(),
  onLinkLine: vi.fn(),
  onNewLine: vi.fn(),
  onCancelChoice: vi.fn(),
};

afterEach(() => {
  cleanup();
  toastError.mockReset();
  vi.mocked(haptic).mockReset();
  vi.mocked(base.onSend).mockReset().mockResolvedValue(undefined);
  vi.mocked(base.onAddToBudget).mockReset();
  vi.mocked(base.onBack).mockReset();
});

describe("EnquiryThread", () => {
  it("renders mine vs theirs bubbles with correct data-mine attribute", () => {
    render(() => <EnquiryThread {...base} />);
    const mineBubble = screen.getByText("Hello vendor").closest("[data-mine]");
    const theirsBubble = screen.getByText("Hi there").closest("[data-mine]");
    expect(mineBubble).toHaveAttribute("data-mine", "true");
    expect(theirsBubble).toHaveAttribute("data-mine", "false");
  });

  it("marks the couple's waiting first message as not delivered, and no other", () => {
    render(() => (
      <EnquiryThread
        {...base}
        messages={[
          msg({ id: "pending", body: "Are you free in March?" }),
          msg({ id: "msg_sent", body: "Hello vendor" }),
        ]}
      />
    ));
    const waiting = screen.getByText("Are you free in March?").closest("[data-message-id]");
    const sent = screen.getByText("Hello vendor").closest("[data-message-id]");
    expect(waiting).toHaveTextContent(/not delivered yet/);
    expect(sent).not.toHaveTextContent(/not delivered yet/);
  });

  describe("an enquiry sent by email", () => {
    const stored = [msg({ id: "pending", body: "Are you free in March?" })];
    const emailed = (o: Partial<EnquiryListItem>) =>
      render(() => (
        <EnquiryThread
          {...base}
          enquiry={enquiry({ routing: "email", quotedMinor: null, ...o })}
          messages={stored}
        />
      ));

    it("says the vendor got the couple's address only when the email carried it", () => {
      emailed({ emailed: true, emailCarriesAddress: true });
      expect(
        screen.getByText(
          "Sent to Blue Roses by email with your email address; they reply to you there.",
        ),
      ).toBeInTheDocument();
      cleanup();
      emailed({ emailed: true, emailCarriesAddress: false });
      expect(
        screen.getByText(
          "Sent to Blue Roses by email. They can reply once they subscribe to Cire Vendor Pro.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/with your email address/)).not.toBeInTheDocument();
    });

    it("says it is still sending until the email has gone", () => {
      emailed({ emailed: false, emailCarriesAddress: true });
      expect(screen.getByText("Sending to Blue Roses by email.")).toBeInTheDocument();
      expect(screen.queryByText(/^Sent to/)).not.toBeInTheDocument();
      expect(
        screen.getByText("Are you free in March?").closest("[data-message-id]"),
      ).toHaveTextContent(/not delivered yet/);
    });

    it("tells a co-host who did not send it that the vendor replies to the sender, not to them", () => {
      emailed({ emailed: true, emailCarriesAddress: true, createdBy: "p_cohost" });
      expect(
        screen.getByText(
          "Sent to Blue Roses by email with the email address of the host who sent it; they reply to that host there.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/your email address/)).not.toBeInTheDocument();
    });

    it("warns once the email was given up, and never says it is still sending", () => {
      emailed({ emailed: false, emailFailed: true, emailCarriesAddress: true });
      expect(
        screen.getByText("We couldn't email Blue Roses. Try contacting them another way."),
      ).toBeInTheDocument();
      expect(screen.queryByText(/^Sending to/)).not.toBeInTheDocument();
      expect(
        screen.getByText("Are you free in March?").closest("[data-message-id]"),
      ).toHaveTextContent(/not delivered yet/);
    });

    it("offers no reply box, and does not call an emailed message undelivered", () => {
      emailed({ emailed: true, emailCarriesAddress: true });
      expect(screen.queryByPlaceholderText(/write a reply/i)).not.toBeInTheDocument();
      expect(
        screen.getByText("Are you free in March?").closest("[data-message-id]"),
      ).not.toHaveTextContent(/not delivered yet/);
    });
  });

  it("tags the vendor's name with its category's name, in sentence case", () => {
    render(() => <EnquiryThread {...base} />);
    expect(chipLook(screen.getByText("Florals"))).toEqual({
      tone: "neutral",
      variant: "filled",
      treatment: "tag",
    });
  });

  it("sends a reply and clears the box", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(() => <EnquiryThread {...base} onSend={onSend} />);
    const box = screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement;
    fireEvent.input(box, { target: { value: "hello there" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("hello there"));
    await waitFor(() => expect(box.value).toBe(""));
    expect(haptic).toHaveBeenCalledWith("commit");
    expect(haptic).not.toHaveBeenCalledWith("reject");
  });

  it("shows a quote card with Add to budget when quotedMinor is set", () => {
    render(() => <EnquiryThread {...base} />);
    expect(screen.getByText(/\$5,000/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add to budget/i })).toBeInTheDocument();
  });

  it("calls onAddToBudget when clicking Add to budget", async () => {
    const onAddToBudget = vi.fn();
    render(() => <EnquiryThread {...base} onAddToBudget={onAddToBudget} />);
    fireEvent.click(screen.getByRole("button", { name: /add to budget/i }));
    await waitFor(() => expect(onAddToBudget).toHaveBeenCalledTimes(1));
  });

  it("hides the send box when canEdit is false", () => {
    render(() => <EnquiryThread {...base} canEdit={false} />);
    expect(screen.queryByPlaceholderText(/write a reply/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /send/i })).not.toBeInTheDocument();
  });

  it("hides Add to budget when canEdit is false", () => {
    render(() => <EnquiryThread {...base} canEdit={false} />);
    expect(screen.queryByRole("button", { name: /add to budget/i })).not.toBeInTheDocument();
  });

  it("does not show quote card when quotedMinor is null", () => {
    render(() => <EnquiryThread {...base} enquiry={enquiry({ quotedMinor: null })} />);
    expect(screen.queryByRole("button", { name: /add to budget/i })).not.toBeInTheDocument();
  });

  it("prints the quote in full, in the wedding's own minor unit", () => {
    const quoted = enquiry({ quotedMinor: 1500 });
    render(() => <EnquiryThread {...base} currency="KWD" enquiry={quoted} />);
    expect(screen.getByText(/^KWD\s1\.500$/)).toBeInTheDocument();
    cleanup();
    render(() => <EnquiryThread {...base} currency="JPY" enquiry={quoted} />);
    expect(screen.getByText(/^(¥|JPY\s)1,500$/)).toBeInTheDocument();
  });

  it("shows no quote, and nothing to add to the budget, until the currency is known", () => {
    render(() => <EnquiryThread {...base} currency={null} />);
    expect(screen.queryByText("Quote")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add to budget/i })).not.toBeInTheDocument();
  });

  it("tells a screen reader the messages are loading", () => {
    render(() => <EnquiryThread {...base} messages={[]} loading={true} />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it("shows an error block when error is set", () => {
    render(() => <EnquiryThread {...base} messages={[]} error="Something went wrong" />);
    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument();
  });

  it("send button is disabled and hidden while the box is blank", () => {
    render(() => <EnquiryThread {...base} />);
    expect(screen.queryByRole("button", { name: /^send$/i })).not.toBeInTheDocument();
    const sendBtn = document.querySelector('button[aria-label="Send"]');
    expect(sendBtn).toBeDisabled();
    expect(sendBtn).toHaveAttribute("aria-hidden", "true");
    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), { target: { value: "   " } });
    expect(sendBtn).toBeDisabled();
    fireEvent.input(screen.getByPlaceholderText(/write a reply/i), { target: { value: "Hi" } });
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled();
  });

  it("keeps text and calls toast.error when onSend rejects", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("network error"));
    render(() => <EnquiryThread {...base} onSend={onSend} />);
    const box = screen.getByPlaceholderText(/write a reply/i) as HTMLTextAreaElement;
    fireEvent.input(box, { target: { value: "test message" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Couldn't send your message. Please try again."),
    );
    expect(box.value).toBe("test message");
    expect(haptic).toHaveBeenCalledWith("reject");
    expect(haptic).not.toHaveBeenCalledWith("commit");
  });
});

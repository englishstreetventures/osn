import { epochMilliseconds } from "@shared/temporal/now";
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
  zapChatId: "chat_1",
  status: "open",
  createdBy: "p_organiser",
  quotedMinor: 500000,
  lastMessageAt: epochMilliseconds(),
  createdAt: epochMilliseconds(),
  updatedAt: epochMilliseconds(),
  vendorName: "Blue Roses",
  category: "florals",
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  ...o,
});

const msg = (over: Partial<EnquiryMessage>): EnquiryMessage => ({
  id: "msg_1",
  side: "couple",
  mine: true,
  senderName: null,
  body: "Hello vendor",
  createdAt: epochMilliseconds(),
  ...over,
});

const base = {
  enquiry: enquiry(),
  messages: [
    msg({ id: "msg_mine", body: "Hello vendor" }),
    msg({ id: "msg_theirs", side: "vendor", mine: false, body: "Hi there" }),
  ],
  ended: null,
  loading: false,
  error: null,
  ownProfileId: "p_organiser",
  currency: "AUD",
  canEdit: true,
  onBack: vi.fn(),
  onSend: vi.fn().mockResolvedValue(undefined),
  onDelete: vi.fn(),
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

  it("names each person who wrote for the vendor, the reader too, and says a co-host wrote for the couple", () => {
    const at = epochMilliseconds();
    render(() => (
      <EnquiryThread
        {...base}
        messages={[
          msg({
            id: "a",
            createdAt: at,
            side: "vendor",
            mine: false,
            senderName: "Priya Raman",
            body: "Hers",
          }),
          msg({
            id: "b",
            createdAt: at + 1,
            side: "vendor",
            mine: true,
            senderName: "Ana Silva",
            body: "Both hats",
          }),
          msg({ id: "c", createdAt: at + 2, side: "couple", mine: false, body: "The other host" }),
          msg({ id: "d", createdAt: at + 3, side: "couple", mine: true, body: "Mine" }),
        ]}
      />
    ));
    const row = (words: string) => screen.getByText(words).closest("li")!;
    const nameOver = (words: string) => row(words).querySelector("[data-sender]");
    expect(nameOver("Hers")).toHaveTextContent("Priya Raman");
    expect(row("Hers")).toHaveAccessibleName(/^Priya Raman wrote at .*: Hers$/);
    expect(nameOver("Both hats")).toHaveTextContent("Ana Silva");
    expect(row("Both hats")).toHaveAttribute("data-mine", "false");
    expect(row("The other host")).toHaveAttribute("data-mine", "true");
    expect(nameOver("The other host")).toHaveTextContent(/^Your co-host$/);
    expect(row("The other host")).toHaveAccessibleName(
      /^Your co-host wrote at .*: The other host$/,
    );
    expect(nameOver("Mine")).toHaveTextContent(/^You$/);
    expect(row("Mine")).toHaveAccessibleName(/^You wrote at .*: Mine$/);
  });

  describe("a conversation that has ended", () => {
    const ENDED =
      "This conversation has ended because the person who started it deleted their Musubi account. You can still reach the vendor through the contact details on their listing.";

    it("says why and where the vendor is, with no reply box and no empty thread", () => {
      render(() => <EnquiryThread {...base} messages={[]} ended={{ justNow: false }} />);
      expect(screen.getByText(ENDED)).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/write a reply/i)).not.toBeInTheDocument();
      expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /add to budget/i })).toBeInTheDocument();
    });

    it("is announced when it ended as the reader was writing", () => {
      render(() => <EnquiryThread {...base} messages={[]} ended={{ justNow: true }} />);
      expect(screen.getByRole("alert")).toHaveTextContent(ENDED);
    });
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

  describe("a first message that has not reached the vendor", () => {
    const REACHES = "Your message hasn't reached Blue Roses yet.";
    const WRITE_AGAIN = `${REACHES} You can write again once it has.`;
    const kept = [msg({ id: "pending", body: "Are you free in March?" })];
    const unopened = enquiry({ zapChatId: null, quotedMinor: null });
    const line = () => screen.queryByText(/hasn't reached/);
    const box = () => screen.queryByPlaceholderText(/write a reply/i);

    it("has a line in place of the reply box", () => {
      render(() => <EnquiryThread {...base} enquiry={unopened} messages={kept} />);
      expect(line()).toHaveTextContent(new RegExp(`^${WRITE_AGAIN}$`));
      expect(box()).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("tells a co-host who can only look that it waits, and nothing about writing", () => {
      render(() => <EnquiryThread {...base} enquiry={unopened} messages={kept} canEdit={false} />);
      expect(line()).toHaveTextContent(new RegExp(`^${REACHES}$`));
      expect(box()).not.toBeInTheDocument();
    });

    it("says so before the messages are read, and when they cannot be", () => {
      render(() => <EnquiryThread {...base} enquiry={unopened} messages={[]} loading />);
      expect(line()).toBeInTheDocument();
      expect(box()).not.toBeInTheDocument();
      cleanup();
      render(() => <EnquiryThread {...base} enquiry={unopened} messages={[]} error="No" />);
      expect(line()).toBeInTheDocument();
      expect(box()).not.toBeInTheDocument();
    });

    it("gives way to the reply box once the conversation has opened", () => {
      render(() => (
        <EnquiryThread {...base} enquiry={enquiry({ zapChatId: "chat_1" })} messages={[]} loading />
      ));
      expect(box()).toBeInTheDocument();
      expect(line()).not.toBeInTheDocument();
      cleanup();
      render(() => (
        <EnquiryThread {...base} enquiry={unopened} messages={[msg({ id: "msg_1" })]} />
      ));
      expect(box()).toBeInTheDocument();
      expect(line()).not.toBeInTheDocument();
    });

    it("is not said of a conversation that has ended, nor of an enquiry sent by email", () => {
      render(() => (
        <EnquiryThread {...base} enquiry={unopened} messages={[]} ended={{ justNow: false }} />
      ));
      expect(line()).not.toBeInTheDocument();
      cleanup();
      render(() => (
        <EnquiryThread
          {...base}
          enquiry={enquiry({ zapChatId: null, routing: "email", emailed: true })}
          messages={kept}
        />
      ));
      expect(line()).not.toBeInTheDocument();
    });
  });

  describe("a first message emailed to a vendor who has not joined Cire", () => {
    const EMAILED = "We've emailed your message to Blue Roses.";
    const kept = [msg({ id: "pending", body: "Are you free in March?" })];
    const unclaimed = enquiry({ zapChatId: null, quotedMinor: null, emailedUnclaimed: true });
    const line = () => screen.queryByText(/We've emailed/);
    const box = () => screen.queryByPlaceholderText(/write a reply/i);

    it("says it went by email and when the couple can write again, in place of the reply box", () => {
      render(() => <EnquiryThread {...base} enquiry={unclaimed} messages={kept} />);
      expect(line()?.textContent).toBe(`${EMAILED} You can write again here once they join Cire.`);
      expect(screen.queryByText(/hasn't reached/)).not.toBeInTheDocument();
      expect(box()).not.toBeInTheDocument();
      expect(
        screen.getByText("Are you free in March?").closest("[data-message-id]"),
      ).not.toHaveTextContent(/not delivered yet/);
    });

    it("tells a co-host who can only look that it was emailed, and nothing about writing", () => {
      render(() => <EnquiryThread {...base} enquiry={unclaimed} messages={kept} canEdit={false} />);
      expect(line()?.textContent).toBe(EMAILED);
    });

    it("gives way to the reply box once the vendor has joined", () => {
      render(() => (
        <EnquiryThread
          {...base}
          enquiry={{ ...unclaimed, zapChatId: "chat_1" }}
          messages={[msg({ id: "msg_1" })]}
        />
      ));
      expect(box()).toBeInTheDocument();
      expect(line()).not.toBeInTheDocument();
    });
  });

  describe("a first message emailed to a vendor whose conversation has not opened", () => {
    const EMAILED = "We've emailed your message to Blue Roses.";
    const kept = [msg({ id: "pending", body: "Are you free in March?" })];
    const moved = enquiry({ zapChatId: null, quotedMinor: null, emailed: true });
    const line = () => screen.queryByText(/We've emailed/);
    const box = () => screen.queryByPlaceholderText(/write a reply/i);

    it("says the vendor has it by email and when the couple can write again, in place of the reply box", () => {
      render(() => <EnquiryThread {...base} enquiry={moved} messages={kept} />);
      expect(line()?.textContent).toBe(
        `${EMAILED} You can write again here once the conversation opens, usually within a day.`,
      );
      expect(screen.queryByText(/hasn't reached/)).not.toBeInTheDocument();
      expect(box()).not.toBeInTheDocument();
      expect(
        screen.getByText("Are you free in March?").closest("[data-message-id]"),
      ).not.toHaveTextContent(/not delivered yet/);
    });

    it("tells a co-host who can only look that it was emailed, and nothing about writing", () => {
      render(() => <EnquiryThread {...base} enquiry={moved} messages={kept} canEdit={false} />);
      expect(line()?.textContent).toBe(EMAILED);
    });

    it("gives way to the reply box once the conversation opens", () => {
      render(() => (
        <EnquiryThread
          {...base}
          enquiry={{ ...moved, zapChatId: "chat_1" }}
          messages={[msg({ id: "msg_1" })]}
        />
      ));
      expect(box()).toBeInTheDocument();
      expect(line()).not.toBeInTheDocument();
    });
  });

  describe("a waiting enquiry whose sender may not read enquiries", () => {
    const ADVICE =
      "The person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one.";
    const kept = [msg({ id: "pending", body: "Are you free in March?" })];
    const waits = (o: Partial<EnquiryListItem> = {}, canEdit = true) =>
      render(() => (
        <EnquiryThread
          {...base}
          enquiry={enquiry({ zapChatId: null, quotedMinor: null, senderLeft: true, ...o })}
          messages={kept}
          canEdit={canEdit}
        />
      ));

    it.each([
      ["an email that went", { emailed: true }, "We've emailed your message to Blue Roses."],
      [
        "an email to a vendor who has not joined",
        { emailedUnclaimed: true },
        "We've emailed your message to Blue Roses.",
      ],
      ["nothing sent", {}, "Your message hasn't reached Blue Roses yet."],
    ])("says what to do in place of when it opens, after %s", (_label, sent, words) => {
      waits(sent);
      expect(screen.getByText(`${words} ${ADVICE}`)).toBeInTheDocument();
      expect(screen.queryByText(/within a day|once they join|once it has/)).toBeNull();
      expect(screen.queryByPlaceholderText(/write a reply/i)).toBeNull();
    });

    it("tells a co-host who can only look what happened, and nothing to do", () => {
      waits({ emailed: true }, false);
      expect(screen.getByText("We've emailed your message to Blue Roses.")).toBeInTheDocument();
    });

    it.each([true, false])(
      "promises no reply in Cire for an email that went without an address, can edit: %s",
      (canEdit) => {
        waits({ routing: "email", emailed: true, emailCarriesAddress: false }, canEdit);
        expect(screen.getByText("Sent to Blue Roses by email.")).toBeInTheDocument();
      },
    );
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
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("hello there", expect.any(String)));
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

import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import EnquiryThread from "../../src/components/EnquiryThread";
import { EnquiryApiError } from "../../src/lib/enquiries-api";
import type { EnquiryListItem, EnquiryMessage } from "../../src/lib/enquiries-store";
import { enquiryRow, NOT_IN_BUDGET } from "../test-support/vendor-budget-server";

vi.mock("@shared/toast", () => ({ toast: { error: vi.fn() } }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

const LEFT = "Rosewood Barn has left Cire, so you can't write to them here any more.";
const SAYS = {
  conversation: LEFT,
  conversation_and_email: `${LEFT} They can still reply to the email we sent them.`,
  email_with_address:
    "We emailed your message to Rosewood Barn. They have since left Cire, but can still reply to that email.",
  email: "We emailed your message to Rosewood Barn. They have since left Cire.",
  email_unsure:
    "We tried to email your message to Rosewood Barn, but we can't tell whether it arrived. They have since left Cire.",
  nothing: "Rosewood Barn left Cire before your message reached them.",
} as const;
type ClosedAfter = keyof typeof SAYS;

const stored = {
  conversation: { routing: "thread", zapChatId: "chat_1" },
  conversation_and_email: {
    routing: "thread",
    zapChatId: "chat_1",
    emailed: true,
    emailCarriesAddress: true,
  },
  email_with_address: { routing: "email", emailed: true, emailCarriesAddress: true },
  email: { routing: "email", emailed: true },
  email_unsure: { routing: "email", emailFailed: true },
  nothing: { routing: "thread" },
} as const satisfies Record<ClosedAfter, Partial<EnquiryListItem>>;
const EVERY = Object.keys(SAYS) as ClosedAfter[];

const closed = (closedAfter: ClosedAfter, over: Partial<EnquiryListItem> = {}) =>
  enquiryRow({
    vendorName: "Rosewood Barn",
    quotedMinor: null,
    ...stored[closedAfter],
    status: "closed",
    closedAfter,
    ...over,
  });
const sent = (id: string): EnquiryMessage => ({
  id,
  side: "couple",
  mine: true,
  senderName: null,
  body: "Is the barn free in March?",
  createdAt: 1_790_000_000_000,
});

const base = {
  ...NOT_IN_BUDGET,
  ended: null,
  loading: false,
  error: null,
  ownProfileId: "p_me",
  currency: "AUD",
  canEdit: true,
  onBack: vi.fn(),
  onDelete: vi.fn(),
  onSend: vi.fn(),
  move: "offered",
  onMove: vi.fn(),
} as const;

const thread = (enquiry: EnquiryListItem, over: object = {}) =>
  render(() => (
    <EnquiryThread
      {...base}
      enquiry={enquiry}
      messages={[sent(enquiry.zapChatId ? "msg_1" : "pending")]}
      {...over}
    />
  ));
const OTHERS = [
  /^Sent to /,
  /^Sending to /,
  /^We couldn't email /,
  /hasn't reached/,
  /write again here/,
];
const said = () => [
  ...Object.values(SAYS).filter((words) => screen.queryByText(words)),
  ...OTHERS.flatMap((words) => screen.queryAllByText(words).map((line) => line.textContent)),
];

afterEach(cleanup);

describe("an enquiry whose vendor has left Cire", () => {
  it.each(EVERY)("says what happened, and that alone: %s", (closedAfter) => {
    thread(closed(closedAfter));
    expect(said()).toEqual([SAYS[closedAfter]]);
    expect(screen.getByText("Is the barn free in March?")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(EVERY)("takes no reply and offers no move, and can be deleted: %s", (closedAfter) => {
    thread(closed(closedAfter));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /move to a conversation/i })).toBeNull();
    expect(screen.queryByText(/now takes enquiries in Cire/)).toBeNull();
    expect(screen.queryByText(/once they subscribe/)).toBeNull();
    expect(screen.queryByText(/not delivered yet/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Delete enquiry with Rosewood Barn" }),
    ).toBeInTheDocument();
  });

  it.each(["conversation", "conversation_and_email"] as const)(
    "blames nobody's account when the chat is lost too: %s",
    (closedAfter) => {
      thread(closed(closedAfter), { messages: [], ended: { justNow: false } });
      expect(said()).toEqual([SAYS[closedAfter]]);
      expect(screen.queryByText(/deleted their Musubi account/)).toBeNull();
      expect(screen.queryByText("No messages yet")).toBeNull();
    },
  );

  it("says so while the messages are read, and when they cannot be", () => {
    thread(closed("conversation"), { messages: [], loading: true });
    expect(said()).toEqual([LEFT]);
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();
    thread(closed("conversation"), { messages: [], error: "Something went wrong." });
    expect(said()).toEqual([LEFT]);
    expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
  });

  it("drops the note that a reply must wait, once a list read again says they left", async () => {
    const [enquiry, setEnquiry] = createSignal(
      enquiryRow({ vendorName: "Rosewood Barn", quotedMinor: null, zapChatId: "chat_1" }),
    );
    const onSend = () => Promise.reject(new EnquiryApiError("awaiting_vendor", 409));
    render(() => (
      <EnquiryThread {...base} enquiry={enquiry()} messages={[sent("msg_1")]} onSend={onSend} />
    ));
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "Lovely!" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await screen.findByText(/write again/);
    setEnquiry(closed("nothing"));
    flush();
    expect(said()).toEqual([SAYS.nothing]);
    expect(screen.queryByText(/write again/)).toBeNull();
  });

  it("says the same to a co-host who can only look, with no Delete", () => {
    thread(closed("email"), { canEdit: false });
    expect(said()).toEqual([SAYS.email]);
    expect(screen.queryByRole("button", { name: /^Delete enquiry/ })).toBeNull();
  });
});

it("an enquiry from an API that says nothing of leaving stays open to a reply", () => {
  thread(enquiryRow({ vendorName: "Rosewood Barn", zapChatId: "chat_1", quotedMinor: null }));
  expect(screen.getByRole("textbox")).toBeInTheDocument();
  expect(screen.queryByText(/left Cire/)).toBeNull();
});

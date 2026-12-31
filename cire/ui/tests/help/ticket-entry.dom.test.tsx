import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HelpStatus } from "../../src/help/status-chip";
import TicketEntry, {
  type TicketEntryProps,
  type WriteAgainOutcome,
  type CloseOutcome,
} from "../../src/help/ticket-entry";
import { deferred } from "../test-support/deferred";

afterEach(cleanup);

const SUPPORT = "support@example.test";
const TEXT = "It happened again.";

const button = (name: string) => screen.getByRole("button", { name });
const missing = (name: string) => screen.queryByRole("button", { name });
const entry = () => screen.getByRole("article");
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Your message");
const type = (value: string) => fireEvent.input(box(), { target: { value } });

const announced = () =>
  within(entry())
    .getAllByRole("status")
    .map((el) => el.textContent)
    .join("");

const MESSAGES: TicketEntryProps["messages"] = [
  { id: "a", author: "customer", text: "My import stopped.", createdAt: 0 },
  { id: "b", author: "support", text: "We put the list back.", createdAt: 1 },
];

const OTHER = "CS-9P3W8R";

function ticket(status: HelpStatus, over: Partial<TicketEntryProps> = {}) {
  const [now, setNow] = createSignal(status);
  const [reference, setReference] = createSignal("CS-7K4M2Q");
  const [messages, setMessages] = createSignal(MESSAGES);
  const onWriteAgain = vi.fn<TicketEntryProps["onWriteAgain"]>(async () => ({ ok: true }));
  const onClose = vi.fn<TicketEntryProps["onClose"]>(async () => {
    setNow("closed");
    return { ok: true };
  });
  render(() => (
    <>
      <TicketEntry
        about={{ page: "Guests" }}
        reference={reference()}
        status={now()}
        messages={messages()}
        supportEmail={SUPPORT}
        onWriteAgain={onWriteAgain}
        onClose={onClose}
        {...over}
      />
      <button type="button">Elsewhere</button>
    </>
  ));
  return { onWriteAgain, onClose, setNow, setReference, setMessages };
}

describe("closing", () => {
  it("reads Closed, and keeps focus on the entry", async () => {
    ticket("answered");
    button("That fixed it").focus();
    fireEvent.click(button("That fixed it"));
    await waitFor(() => expect(within(entry()).queryByText("Closed")).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(entry()));
    expect(missing("That fixed it")).toBeNull();
    expect(announced()).toBe("");
  });

  it("asks once for two presses", async () => {
    const answer = deferred<{ ok: true }>();
    const onClose = vi.fn(() => answer.promise);
    ticket("answered", { onClose });
    fireEvent.click(button("That fixed it"));
    fireEvent.click(button("Closing…"));
    expect(onClose).toHaveBeenCalledTimes(1);
    answer.resolve({ ok: true });
    await waitFor(() => expect(missing("Closing…")).toBeNull());
  });

  it("leaves focus where the person has moved it", async () => {
    const answer = deferred<{ ok: true }>();
    ticket("answered", { onClose: () => answer.promise });
    fireEvent.click(button("That fixed it"));
    button("Elsewhere").focus();
    answer.resolve({ ok: true });
    await waitFor(() => expect(missing("Closing…")).toBeNull());
    expect(document.activeElement).toBe(button("Elsewhere"));
    expect(screen.getByRole("status").textContent).toBe("This request is closed.");
  });

  it("does not say it closed when it did not, to someone who has moved on", async () => {
    const answer = deferred<CloseOutcome>();
    const { setNow } = ticket("answered", { onClose: () => answer.promise });
    fireEvent.click(button("That fixed it"));
    button("Elsewhere").focus();
    answer.resolve({ ok: false, reason: "failed" });
    await screen.findByRole("alert");
    expect(announced()).toBe("");
    expect(document.activeElement).toBe(button("Elsewhere"));
    setNow("new");
    flush();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps focus on the entry when it did not close and is answered no more", async () => {
    const answer = deferred<{ ok: false; reason: "failed" }>();
    const { setNow } = ticket("answered", { onClose: () => answer.promise });
    button("That fixed it").focus();
    fireEvent.click(button("That fixed it"));
    setNow("new");
    flush();
    answer.resolve({ ok: false, reason: "failed" });
    await waitFor(() => expect(document.activeElement).toBe(entry()));
    setNow("answered");
    flush();
    expect(missing("That fixed it")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["failed", async () => ({ ok: false, reason: "failed" }) as const, /Try again in a moment\.$/],
    [
      "signed out",
      async () => ({ ok: false, reason: "signed_out" }) as const,
      /You're signed out, so sign in again first\.$/,
    ],
    ["off", async () => ({ ok: false, reason: "off" }) as const, /Help is closed for now\.$/],
    ["one that throws", () => Promise.reject(new Error("offline")), /Try again in a moment\.$/],
  ])("says when it did not close, and can be asked again: %s", async (_, answer, why) => {
    const onClose = vi.fn<TicketEntryProps["onClose"]>(answer);
    ticket("answered", { onClose });
    button("That fixed it").focus();
    fireEvent.click(button("That fixed it"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/^Error/);
    expect(alert.textContent).toContain("We couldn't close this.");
    expect(alert.textContent).toMatch(why);
    expect(document.activeElement?.contains(alert)).toBe(true);
    expect(entry().contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("link", { name: SUPPORT }).getAttribute("href")).toBe(
      `mailto:${SUPPORT}`,
    );
    fireEvent.click(button("That fixed it"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each(["new", "closed"] as const)(
    "is offered on an answered ticket alone, and writing again on any: %s",
    (status) => {
      ticket(status);
      expect(missing("That fixed it")).toBeNull();
      expect(missing("Write again")).not.toBeNull();
    },
  );
});

describe("writing again", () => {
  it("takes the place of a close that failed, and of the two buttons", async () => {
    ticket("answered", { onClose: async () => ({ ok: false, reason: "failed" }) });
    fireEvent.click(button("That fixed it"));
    await screen.findByRole("alert");
    fireEvent.click(button("Write again"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(missing("That fixed it")).toBeNull();
    fireEvent.click(button("Cancel"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the box with focus in it, sends once, and hands focus back", async () => {
    const answer = deferred<{ ok: true }>();
    const onWriteAgain = vi.fn<TicketEntryProps["onWriteAgain"]>(() => answer.promise);
    ticket("answered", { onWriteAgain });
    fireEvent.click(button("Write again"));
    expect(document.activeElement).toBe(box());
    type(` ${TEXT}\n`);
    fireEvent.click(button("Send"));
    expect(fireEvent.submit(box().form!)).toBe(false);
    fireEvent.click(button("Sending…"));
    fireEvent.click(button("Cancel"));
    expect(onWriteAgain.mock.calls).toEqual([[TEXT]]);
    expect(box().readOnly).toBe(true);

    answer.resolve({ ok: true });
    await waitFor(() => expect(document.activeElement).toBe(button("Write again")));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen.getByText("Your message is sent.").closest("[role=status], output"),
    ).not.toBeNull();
    fireEvent.click(button("Write again"));
    expect(box().value).toBe("");
  });

  it.each([
    ["ticket_full", /^Warning/, /start a new one/],
    ["too_many", /^Warning/, /today\.$/],
    ["signed_out", /^Error/, /signed out/],
    ["off", /^Error/, /closed for now/],
    ["failed", /^Error/, /still here\.$/],
  ] as const)("keeps the words and says why when it fails: %s", async (reason, mark, why) => {
    ticket("answered", { onWriteAgain: async () => ({ ok: false, reason }) });
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Send"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn't send this. Your message is still here.");
    expect(alert.textContent).toMatch(mark);
    expect(alert.textContent).toMatch(why);
    expect(document.activeElement?.contains(alert)).toBe(true);
    expect(screen.queryByRole("link", { name: SUPPORT })).not.toBeNull();
    expect(box().value).toBe(TEXT);
  });

  it("keeps the words when the send throws", async () => {
    ticket("answered", { onWriteAgain: () => Promise.reject(new Error("offline")) });
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Send"));
    await screen.findByRole("alert");
    expect(box().value).toBe(TEXT);
    expect(missing("Send")).not.toBeNull();
  });

  it.each([
    ["sent", { ok: true }, "Your message is sent."],
    ["not sent", { ok: false, reason: "failed" }, ""],
  ] as const)("leaves focus where the person has moved it: %s", async (_, outcome, said) => {
    const answer = deferred<WriteAgainOutcome>();
    ticket("answered", { onWriteAgain: () => answer.promise });
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Send"));
    button("Elsewhere").focus();
    answer.resolve(outcome);
    await waitFor(() => expect(missing("Sending…")).toBeNull());
    expect(document.activeElement).toBe(button("Elsewhere"));
    expect(announced()).toBe(said);
  });

  it("opens with no line from a failure before, after Cancel", async () => {
    ticket("answered", { onWriteAgain: async () => ({ ok: false, reason: "failed" }) });
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Send"));
    await screen.findByRole("alert");
    fireEvent.click(button("Cancel"));
    fireEvent.click(button("Write again"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box().value).toBe(TEXT);
  });

  it("marks an empty message alone, in place of a failure's line, and none after Cancel", async () => {
    ticket("answered", { onWriteAgain: async () => ({ ok: false, reason: "failed" }) });
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Send"));
    await screen.findByRole("alert");
    type("");
    fireEvent.click(button("Send"));
    expect(screen.getByRole("alert").textContent).toContain("Write your message first.");
    fireEvent.click(button("Cancel"));
    fireEvent.click(button("Write again"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box().getAttribute("aria-invalid")).toBeNull();
  });

  it("says why again at a second press with nothing written", () => {
    ticket("answered");
    fireEvent.click(button("Write again"));
    fireEvent.click(button("Send"));
    const first = screen.getByRole("alert");
    fireEvent.click(button("Send"));
    expect(screen.getByRole("alert")).not.toBe(first);
  });

  it("does not send an empty message", () => {
    const { onWriteAgain } = ticket("answered");
    fireEvent.click(button("Write again"));
    fireEvent.click(button("Send"));
    expect(onWriteAgain).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box());
    expect(box().getAttribute("aria-invalid")).toBe("true");
    type(TEXT);
    expect(box().getAttribute("aria-invalid")).toBeNull();
  });

  it("keeps an unsent draft through Cancel, which hands focus back", () => {
    ticket("answered");
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Cancel"));
    expect(document.activeElement).toBe(button("Write again"));
    fireEvent.click(button("Write again"));
    expect(box().value).toBe(TEXT);
  });

  it("keeps a draft when an answer arrives while it is being written", () => {
    const { setNow } = ticket("new");
    fireEvent.click(button("Write again"));
    type(TEXT);
    const typed = box();
    setNow("answered");
    flush();
    expect(box()).toBe(typed);
    expect(box().value).toBe(TEXT);
  });
});

describe("another request in the same place", () => {
  it("opens with no box and no draft", () => {
    const { setReference } = ticket("answered");
    fireEvent.click(button("Write again"));
    type("for the first one alone");
    setReference(OTHER);
    flush();
    expect(within(entry()).queryByText(OTHER)).not.toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(button("Write again"));
    expect(box().value).toBe("");
  });

  it.each([
    ["sent", { ok: true }],
    ["not sent", { ok: false, reason: "ticket_full" }],
  ] as const)("is untouched by the first one's answer: %s", async (_, outcome) => {
    const answer = deferred<WriteAgainOutcome>();
    const { setReference } = ticket("answered", { onWriteAgain: () => answer.promise });
    fireEvent.click(button("Write again"));
    type("for the first one alone");
    fireEvent.click(button("Send"));
    setReference(OTHER);
    flush();
    fireEvent.click(button("Write again"));
    type(TEXT);
    answer.resolve(outcome);
    await answer.promise;
    await new Promise((done) => setTimeout(done));
    expect(box().value).toBe(TEXT);
    expect(document.activeElement).toBe(box());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(announced()).toBe("");
  });
});

it("keeps each message's element when the same request is read again", () => {
  const { setMessages } = ticket("answered");
  const before = screen.getAllByRole("listitem");
  setMessages([
    ...structuredClone(MESSAGES),
    { id: "c", author: "customer", text: TEXT, createdAt: 2 },
  ]);
  flush();
  const after = screen.getAllByRole("listitem");
  expect(after).toHaveLength(3);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).toBe(before[1]);
});

describe("what an entry shows", () => {
  const HOUR = 60 * 60 * 1000;
  const NOON = Temporal.PlainDateTime.from("2026-12-08T12:00").toZonedDateTime(
    Temporal.Now.timeZoneId(),
  ).epochMilliseconds;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOON });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names itself, says what it is about, and dates each message under its writer", () => {
    ticket("answered", {
      about: { page: "Guests", subject: "Rosa & Viktor", reason: "Your plan is full" },
      messages: [
        { id: "a", author: "customer", text: "It stopped.\nTwice.", createdAt: NOON - 24 * HOUR },
        { id: "b", author: "support", text: "We put the list back.", createdAt: NOON - HOUR },
      ],
    });
    const named = screen.getByRole("article", { name: "Your plan is full Answered" });
    expect(announced()).toBe("");
    expect(within(named).queryByText("CS-7K4M2Q")).not.toBeNull();
    expect(within(named).queryByText("Guests")).not.toBeNull();
    expect(within(named).queryByText("Rosa & Viktor")).not.toBeNull();

    const items = screen.getAllByRole("listitem");
    const headings = items.map((item) => within(item).getByRole("heading").textContent);
    expect(headings).toEqual(["You wrote", "Answer from support"]);
    const [asked, answered] = items.map((item) => item.querySelector("time"));
    expect(asked?.textContent).toMatch(/^Yesterday 12:00/);
    expect(asked?.dateTime).toBe(epochMillisecondsToIso(NOON - 24 * HOUR));
    expect(answered?.textContent).toMatch(/^Today 11:00/);
    expect(items[0]?.textContent).toContain("It stopped.\nTwice.");
  });
});

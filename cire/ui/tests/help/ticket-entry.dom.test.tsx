import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HelpStatus } from "../../src/help/status-chip";
import TicketEntry, { type TicketEntryProps } from "../../src/help/ticket-entry";
import { deferred } from "../test-support/deferred";

afterEach(cleanup);

const SUPPORT = "support@example.test";
const TEXT = "It happened again.";

const button = (name: string) => screen.getByRole("button", { name });
const missing = (name: string) => screen.queryByRole("button", { name });
const entry = () => screen.getByRole("article");
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Your message");
const type = (value: string) => fireEvent.input(box(), { target: { value } });

const MESSAGES: TicketEntryProps["messages"] = [
  { id: "a", author: "customer", text: "My import stopped.", createdAt: 0 },
  { id: "b", author: "support", text: "We put the list back.", createdAt: 1 },
];

function ticket(status: HelpStatus, over: Partial<TicketEntryProps> = {}) {
  const [now, setNow] = createSignal(status);
  const onWriteAgain = vi.fn<TicketEntryProps["onWriteAgain"]>(async () => ({ ok: true }));
  const onClose = vi.fn<TicketEntryProps["onClose"]>(async () => {
    setNow("closed");
    return { ok: true };
  });
  render(() => (
    <>
      <TicketEntry
        about={{ page: "Guests" }}
        reference="CS-7K4M2Q"
        status={now()}
        messages={MESSAGES}
        supportEmail={SUPPORT}
        onWriteAgain={onWriteAgain}
        onClose={onClose}
        {...over}
      />
      <button type="button">Elsewhere</button>
    </>
  ));
  return { onWriteAgain, onClose, setNow };
}

describe("closing", () => {
  it("reads Closed, and keeps focus on the entry", async () => {
    ticket("answered");
    button("That fixed it").focus();
    fireEvent.click(button("That fixed it"));
    await waitFor(() => expect(within(entry()).queryByText("Closed")).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(entry()));
    expect(missing("That fixed it")).toBeNull();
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

  it.each([
    ["failed", async () => ({ ok: false, reason: "failed" }) as const],
    ["signed out", async () => ({ ok: false, reason: "signed_out" }) as const],
    ["off", async () => ({ ok: false, reason: "off" }) as const],
    ["one that throws", () => Promise.reject(new Error("offline"))],
  ])("says when it did not close, and can be asked again: %s", async (_, answer) => {
    const onClose = vi.fn<TicketEntryProps["onClose"]>(answer);
    ticket("answered", { onClose });
    fireEvent.click(button("That fixed it"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn't close this.");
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
    ["ticket_full", /start a new one/],
    ["too_many", /today\.$/],
    ["signed_out", /signed out/],
    ["off", /closed for now/],
    ["failed", /still here\.$/],
  ] as const)("keeps the words and says why when it fails: %s", async (reason, why) => {
    ticket("answered", { onWriteAgain: async () => ({ ok: false, reason }) });
    fireEvent.click(button("Write again"));
    type(TEXT);
    fireEvent.click(button("Send"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn't send this. Your message is still here.");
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

  it("does not send an empty message", () => {
    const { onWriteAgain } = ticket("answered");
    fireEvent.click(button("Write again"));
    fireEvent.click(button("Send"));
    expect(onWriteAgain).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box());
    expect(box().getAttribute("aria-invalid")).toBe("true");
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

it("puts Answer from support over support's messages alone", () => {
  ticket("answered");
  const items = screen.getAllByRole("listitem");
  const headings = items.map((item) => within(item).getByRole("heading").textContent);
  expect(headings).toEqual(["You wrote", "Answer from support"]);
});

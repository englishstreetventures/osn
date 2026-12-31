import { Temporal } from "@shared/temporal";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";

import TicketList, { type HelpTicket } from "../../src/help/ticket-list";
import UnreadDot from "../../src/help/unread-dot";

afterEach(cleanup);

const DATE = Temporal.PlainDateTime.from("2020-04-14T09:12").toZonedDateTime(
  Temporal.Now.timeZoneId(),
).epochMilliseconds;

const TICKETS: readonly HelpTicket[] = [
  { id: "a", about: { page: "Guests" }, status: "answered", date: 0, unread: true },
  { id: "b", about: { page: "Budget" }, status: "answered", date: 0, unread: false },
];

it("opens the ticket pressed, and marks only an unread one in words", () => {
  const onOpen = vi.fn();
  render(() => <TicketList tickets={TICKETS} onOpen={onOpen} />);
  const [guests, budget] = screen.getAllByRole("button");
  expect(guests?.textContent).toContain("New answer");
  expect(budget?.textContent).not.toContain("New answer");
  fireEvent.click(budget!);
  expect(onOpen.mock.calls).toEqual([["b"]]);
});

it.each([
  ["new", { page: "Guests" }, "Guests", "Sent"],
  ["answered", { page: "Guests", subject: "Ana & Ben" }, "Guests", "Answered"],
  ["closed", { page: "Guests", reason: "Your plan is full" }, "Your plan is full", "Closed"],
] as const)("leads a row with why, else where, and its status: %s", (status, about, lead, word) => {
  render(() => (
    <TicketList
      tickets={[{ id: "a", about, status, date: DATE, unread: false }]}
      onOpen={vi.fn()}
    />
  ));
  const words = screen.getByRole("button").textContent ?? "";
  expect(words.startsWith(`${lead}${word}`)).toBe(true);
  const rest = Object.values(about).filter((part) => part !== lead);
  for (const part of rest) expect(words).toContain(part);
  expect(words.split(lead)).toHaveLength(2);
  expect(words).toMatch(/14.*2020.*9:12/);
});

it.each([
  [{ page: "Guests", subject: "Ana & Ben", reason: "Your plan is full" }, "Guests · , Ana & Ben"],
  [{ page: "Guests", subject: "Ana & Ben" }, "Ana & Ben"],
  [{ page: "Guests", subject: "" }, null],
  [{ page: "Guests" }, null],
])("parts the rest of what it is about with a dot, and draws no empty line: %j", (about, rest) => {
  render(() => (
    <TicketList
      tickets={[{ id: "a", about, status: "new", date: DATE, unread: false }]}
      onOpen={vi.fn()}
    />
  ));
  const [, line, ...others] = screen.getByRole("button").children;
  expect(others.length === 1 ? line?.textContent : null).toBe(rest);
});

it("keeps each row, and focus on it, when the same list is read again", () => {
  const [tickets, setTickets] = createSignal(TICKETS);
  render(() => <TicketList tickets={tickets()} onOpen={vi.fn()} />);
  const [guests, budget] = screen.getAllByRole("button");
  budget?.focus();
  const [first, second] = structuredClone(TICKETS);
  setTickets([{ ...second!, id: "c" }, { ...first!, unread: false }, second!]);
  flush();
  expect(screen.getAllByRole("button")[1]).toBe(guests);
  expect(screen.getAllByRole("button")[2]).toBe(budget);
  expect(document.activeElement).toBe(budget);
  expect(guests?.textContent).not.toContain("New answer");
});

it("says so when there is nothing to list", () => {
  render(() => <TicketList tickets={[]} onOpen={vi.fn()} />);
  expect(screen.queryByText("No requests yet")).not.toBeNull();
  expect(screen.queryByRole("list")).toBeNull();
});

it.each([
  [0, ""],
  [1, "1 unread answer"],
  [2, "2 unread answers"],
])("counts unread answers in words: %i", (count, words) => {
  const { container } = render(() => <UnreadDot count={count} />);
  expect(container.textContent).toBe(words);
  expect(container.childElementCount).toBe(count === 0 ? 0 : 1);
});

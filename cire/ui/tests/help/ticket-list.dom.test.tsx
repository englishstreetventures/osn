import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

import TicketList, { type HelpTicket } from "../../src/help/ticket-list";
import UnreadDot from "../../src/help/unread-dot";

afterEach(cleanup);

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
    <TicketList tickets={[{ id: "a", about, status, date: 0, unread: false }]} onOpen={vi.fn()} />
  ));
  const words = screen.getByRole("button").textContent ?? "";
  expect(words.startsWith(`${lead}${word}`)).toBe(true);
  const rest = Object.values(about).filter((part) => part !== lead);
  for (const part of rest) expect(words).toContain(part);
  expect(words.split(lead)).toHaveLength(2);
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

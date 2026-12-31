import TicketList, { type HelpTicket } from "@cire/ui/help/ticket-list";

import { helpStory } from "./help-panel.tsx";

export const meta = { title: "cire/ui/TicketList", layout: "padded" as const };

const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => Date.now() - hours * HOUR;

const tickets = (): readonly HelpTicket[] => [
  {
    id: "a",
    about: { page: "Guests", subject: "Rosa & Viktor", reason: "Your plan is full" },
    status: "answered",
    date: ago(1),
    unread: true,
  },
  {
    id: "b",
    about: { page: "Budget", subject: "Rosa & Viktor" },
    status: "new",
    date: ago(26),
    unread: false,
  },
  {
    id: "c",
    about: { page: "Seating chart", subject: "Rosa & Viktor" },
    status: "answered",
    date: ago(24 * 9),
    unread: false,
  },
  { id: "d", about: { page: "Another page" }, status: "closed", date: ago(24 * 40), unread: false },
];

export const Requests = helpStory({
  title: "TicketList — requests",
  intro: "One of each status, the first with an answer nobody has read. Each row is one press.",
  draw: () => <TicketList tickets={tickets()} onOpen={() => {}} />,
});

export const Empty = helpStory({
  title: "TicketList — empty",
  intro: "Before the first request.",
  draw: () => <TicketList tickets={[]} onOpen={() => {}} />,
});

export const LongWords = helpStory({
  title: "TicketList — long words",
  intro: "Names nobody planned for: one with no space to break at, and one written right to left.",
  draw: () => (
    <TicketList
      tickets={[
        {
          id: "a",
          about: {
            page: "Guests",
            subject: "Wolfeschlegelsteinhausenbergerdorff-Papadimitrakopoulos & Bartholomew-Smythe",
            reason: "You have used every message your plan holds this month",
          },
          status: "answered",
          date: ago(2),
          unread: true,
        },
        {
          id: "b",
          about: { page: "Guests", subject: "נועה ואיתן" },
          status: "new",
          date: ago(3),
          unread: false,
        },
      ]}
      onOpen={() => {}}
    />
  ),
});

import Button from "@cire/ui/button";
import { HelpOutline, HelpWait } from "@cire/ui/help/help-outline";
import HelpPage, { type HelpPageProps } from "@cire/ui/help/help-page";
import type { SupportTicket } from "@cire/ui/lib/support-requests";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import { helpStory, SUPPORT } from "./help-panel.tsx";

export const meta = { title: "cire/ui/HelpPage", layout: "padded" as const };

const HOUR = 60 * 60 * 1000;
const WAIT_MS = 600;

const later = () =>
  new Promise<void>((done) => {
    setTimeout(done, WAIT_MS);
  });

const never = () => new Promise<never>(() => {});

const ROSA = { id: "wed_rosa", name: "Rosa & Viktor" };

const TICKETS: readonly SupportTicket[] = [
  {
    id: "guests",
    reference: "CS-7K4M2Q",
    status: "answered",
    about: { page: "guests", subject: ROSA, reason: "plan_full" },
    createdAt: Date.now() - 27 * HOUR,
    lastMessageAt: Date.now() - 2 * HOUR,
    unread: true,
  },
  {
    id: "budget",
    reference: "CS-3HT9WX",
    status: "new",
    about: { page: "budget", subject: ROSA },
    createdAt: Date.now() - 30 * HOUR,
    lastMessageAt: Date.now() - 30 * HOUR,
    unread: false,
  },
];

const PAGES = new Map([
  ["guests", "Guests"],
  ["budget", "Budget"],
]);

function Page(props: {
  tickets?: readonly SupportTicket[];
  startAt?: string;
  readTickets?: HelpPageProps["support"]["readTickets"];
  readTicket?: HelpPageProps["support"]["readTicket"];
}): JSX.Element {
  const [ticketId, setTicketId] = createSignal<string | undefined>(() => props.startAt);
  const [tickets, setTickets] = createSignal<readonly SupportTicket[] | null>(null);

  const support: HelpPageProps["support"] = {
    tickets,
    sent: () => 0,
    readTickets: async () => {
      if (props.readTickets) return props.readTickets();
      await later();
      setTickets(props.tickets ?? TICKETS);
      return true;
    },
    readTicket: async (id) => {
      if (props.readTicket) return props.readTicket(id);
      await later();
      const ticket = TICKETS.find((held) => held.id === id);
      if (!ticket) return { ok: false, reason: "not_found" };
      return {
        ok: true,
        ticket,
        messages: [
          {
            id: "asked",
            author: "customer",
            text: "Can we add thirty more guests before Saturday?",
            createdAt: ticket.createdAt,
          },
        ],
      };
    },
    writeAgain: async () => {
      await later();
      return { ok: true };
    },
    close: async () => {
      await later();
      return { ok: true };
    },
  };

  return (
    <HelpPage
      support={support}
      ticketId={ticketId()}
      onOpen={setTicketId}
      onBack={() => setTicketId(undefined)}
      pageWords={(key) => PAGES.get(key) ?? "Another page"}
      supportEmail={SUPPORT}
      ask={<Button size="sm">Ask for help</Button>}
    />
  );
}

export const Requests = helpStory({
  title: "HelpPage — requests",
  intro: "Open a request, then leave it: focus goes to the entry, and back to its row.",
  draw: () => <Page />,
});

export const Empty = helpStory({
  title: "HelpPage — empty",
  intro: "Before the first request, and all a co-host sees of someone else's.",
  draw: () => <Page tickets={[]} />,
});

export const Waiting = helpStory({
  title: "HelpPage — loading",
  intro: "The outline of three requests, under the heading, after 300ms.",
  draw: () => <Page readTickets={never} />,
});

export const WaitingForOne = helpStory({
  title: "HelpPage — loading one request",
  intro: "The outline of a request, under the way back to the list.",
  draw: () => <Page startAt="guests" readTicket={never} />,
});

export const CodeOnItsWay = helpStory({
  title: "HelpPage — its code on the way",
  intro: "HelpOutline, drawn with none of the page's own code.",
  draw: () => (
    <HelpWait says="Opening Help…">
      <HelpOutline />
    </HelpWait>
  ),
});

export const ListFailed = helpStory({
  title: "HelpPage — not loaded",
  intro: "The support address stands under the way to try again.",
  draw: () => <Page readTickets={async () => false} />,
});

export const NotFound = helpStory({
  title: "HelpPage — not found",
  intro: "Someone else's request reads as one that does not exist.",
  draw: () => (
    <Page startAt="other" readTicket={async () => ({ ok: false, reason: "not_found" })} />
  ),
});

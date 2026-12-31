import type { HelpAbout } from "./about";
import type { HelpStatus } from "./status-chip";

export interface HelpTicket {
  readonly id: string;
  readonly about: HelpAbout;
  readonly status: HelpStatus;
  readonly date: number;
  readonly unread: boolean;
}

export default function TicketList(_props: {
  tickets: readonly HelpTicket[];
  onOpen: (id: string) => void;
}) {
  return <ul />;
}

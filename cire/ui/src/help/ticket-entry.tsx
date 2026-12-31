import type { HelpAbout } from "./about";
import type { HelpStatus } from "./status-chip";

export interface HelpMessage {
  readonly id: string;
  readonly author: "customer" | "support";
  readonly text: string;
  readonly createdAt: number;
}

export interface TicketEntryProps {
  about: HelpAbout;
  reference: string;
  status: HelpStatus;
  messages: readonly HelpMessage[];
  supportEmail: string;
  onWriteAgain: (text: string) => Promise<
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly reason: "ticket_full" | "too_many" | "signed_out" | "off" | "failed";
      }
  >;
  onClose: () => Promise<
    { readonly ok: true } | { readonly ok: false; readonly reason: "signed_out" | "off" | "failed" }
  >;
}

export default function TicketEntry(_props: TicketEntryProps) {
  return <article />;
}

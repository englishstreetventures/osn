import HelpPage from "@cire/ui/help/help-page";
import type { SupportRequests } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";
import { createMemo } from "solid-js";

import { HELP_PAGE } from "../lib/help";
import { helpPageWords } from "../lib/help-words";
import HelpAsk, { CLEAR_OF_TOP_BAR } from "./HelpAsk";

/** The vendor's Help page: their own requests, and the one `ticketId` names. */
export default function HelpView(props: {
  support: SupportRequests;
  ticketId: string | undefined;
  onOpen: (ticketId: string) => void;
  onBack: () => void;
}) {
  const ask = createMemo(() => (
    <HelpAsk
      label="Ask for help"
      look="row"
      place={{ page: HELP_PAGE }}
      send={props.support.send}
    />
  ));
  return (
    <div class={CLEAR_OF_TOP_BAR}>
      <HelpPage
        support={props.support}
        ticketId={props.ticketId}
        onOpen={(id) => props.onOpen(id)}
        onBack={() => props.onBack()}
        pageWords={helpPageWords}
        supportEmail={LEGAL_ENTITY.supportEmail}
        ask={ask()}
      />
    </div>
  );
}

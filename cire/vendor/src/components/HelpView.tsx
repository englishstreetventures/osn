import HelpPage from "@cire/ui/help/help-page";
import type { SupportRequests } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";
import { createMemo } from "solid-js";

import { helpPageWords } from "../lib/help-pages";
import HelpAsk from "./HelpAsk";
import HollowWait from "./HollowWait";
import { PaneBody } from "./PaneParts";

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
      place={{ page: "vendor/help" }}
      send={props.support.send}
    />
  ));
  return (
    <HelpPage
      support={props.support}
      ticketId={props.ticketId}
      onOpen={(id) => props.onOpen(id)}
      onBack={() => props.onBack()}
      pageWords={helpPageWords}
      supportEmail={LEGAL_ENTITY.supportEmail}
      ask={ask()}
      wait={(says) => (
        <HollowWait says={says}>
          <PaneBody view="enquiry" />
        </HollowWait>
      )}
    />
  );
}

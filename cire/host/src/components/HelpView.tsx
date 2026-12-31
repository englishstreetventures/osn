import Button from "@cire/ui/button";
import HelpPage from "@cire/ui/help/help-page";
import type { SupportRequests } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";

import { HELP_PAGE, useHelp } from "../lib/help";
import { helpPageWords } from "../lib/help-words";
import { CLEAR_OF_SAVE_BAR, CLEAR_OF_STUCK_STACK } from "../lib/save-bar";

/** The host's Help page: their own requests, and the one `ticketId` names. */
export default function HelpView(props: {
  support: SupportRequests;
  ticketId: string | undefined;
  onOpen: (ticketId: string) => void;
  onBack: () => void;
}) {
  const help = useHelp();
  return (
    <div class={`${CLEAR_OF_STUCK_STACK} ${CLEAR_OF_SAVE_BAR}`}>
      <HelpPage
        support={props.support}
        ticketId={props.ticketId}
        onOpen={(id) => props.onOpen(id)}
        onBack={() => props.onBack()}
        pageWords={helpPageWords}
        supportEmail={LEGAL_ENTITY.supportEmail}
        ask={
          <Button
            variant="primary"
            size="sm"
            type="button"
            onPointerEnter={() => help.warm()}
            onFocus={() => help.warm()}
            onClick={() => help.ask({ page: HELP_PAGE })}
          >
            Ask for help
          </Button>
        }
      />
    </div>
  );
}

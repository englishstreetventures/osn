import Button from "@cire/ui/button";
import HelpForm, { type SendOutcome } from "@cire/ui/help/help-form";
import { type NewSupportRequest, supportReasonWords } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";
import { Modal } from "@shared/ui/ui/modal";
import { createMemo, createSignal, createUniqueId, untrack } from "solid-js";

import { HELP_PAGE, type HelpPlace } from "../lib/help";
import { helpPageWords } from "../lib/help-words";

/**
 * The form a host asks for help with, over the page they are on.
 *
 * The form outlives a close: `Modal` takes its body off the page as it closes,
 * so the form is built once, out here, and set back in when it opens. The words
 * and the address stay until they are sent, whatever closes it, and the page
 * they are about is the one Help was last asked from. After a request is sent,
 * the next opening starts a form afresh. Nothing is kept past the page.
 */
export default function HelpDialog(props: {
  open: boolean;
  place: HelpPlace;
  send: (request: NewSupportRequest) => Promise<SendOutcome>;
  onClose: () => void;
}) {
  const titleId = createUniqueId();
  const [round, setRound] = createSignal(0);
  let isSent = false;

  async function send(message: { text: string; replyTo: string | undefined; withAbout: boolean }) {
    const { page, weddingId, reason } = props.place;
    const outcome = await props.send({
      text: message.text,
      replyTo: message.replyTo,
      about: message.withAbout ? { page, weddingId, reason } : undefined,
    });
    isSent = outcome.ok;
    return outcome;
  }

  const form = createMemo(() => {
    round();
    return untrack(() => (
      <HelpForm
        about={
          props.place.page === HELP_PAGE
            ? undefined
            : {
                page: helpPageWords(props.place.page),
                subject: props.place.weddingName,
                reason: props.place.reason && supportReasonWords(props.place.reason),
              }
        }
        onRemoveAbout={() => {}}
        address="optional"
        supportEmail={LEGAL_ENTITY.supportEmail}
        onSend={send}
      />
    ));
  });

  function startAfresh() {
    if (!isSent) return;
    isSent = false;
    setRound((n) => n + 1);
  }

  return (
    <Modal
      open={props.open}
      onClose={() => props.onClose()}
      afterClose={startAfresh}
      dismissable={false}
      labelledBy={titleId}
      class="mt-[7.5vh] w-full max-w-lg gap-5 overflow-y-auto open:flex open:flex-col"
    >
      <header class="flex items-start justify-between gap-4">
        <h2 id={titleId} class="font-display text-text text-ui-lg leading-ui-tight font-light">
          Ask for help
        </h2>
        <Button
          variant="bare"
          type="button"
          aria-label="Close"
          class="shrink-0"
          onClick={() => props.onClose()}
        >
          ✕
        </Button>
      </header>
      {form()}
    </Modal>
  );
}

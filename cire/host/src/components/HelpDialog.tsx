import HelpForm, { type SendOutcome } from "@cire/ui/help/help-form";
import { type NewSupportRequest, supportReasonWords } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";
import { Modal } from "@shared/ui/ui/modal";
import { ModalClose, ModalHeader } from "@shared/ui/ui/modal-parts";
import { createMemo, createSignal, createUniqueId, untrack } from "solid-js";

import { HELP_PAGE, type HostHelpPlace } from "../lib/help";
import { helpPageWords } from "../lib/help-words";

/**
 * The form a host asks for help with, over the page they are on.
 *
 * The form outlives a close: `Modal` takes its body off the page as it closes,
 * so the form is built once, out here, and set back in when it opens. The words
 * and the address stay until they are sent, whatever closes it, and the page
 * they are about is the one Help was last asked from. Once a request is sent
 * and the form has been closed on its reference, the next opening starts a form
 * afresh; one that is sent after a close shows its reference on the next
 * opening. Nothing is kept past the page.
 *
 * Each opening puts focus on the title. The title row stays in place while the
 * form scrolls under it.
 */
export default function HelpDialog(props: {
  open: boolean;
  place: HostHelpPlace;
  send: (request: NewSupportRequest) => Promise<SendOutcome>;
  onClose: () => void;
}) {
  const titleId = createUniqueId();
  const [round, setRound] = createSignal(0);
  let isSent = false;
  let isDone = false;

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
                subjectId: props.place.weddingId,
                reason: props.place.reason && supportReasonWords(props.place.reason),
              }
        }
        address="optional"
        supportEmail={LEGAL_ENTITY.supportEmail}
        onSend={send}
      />
    ));
  });

  function close() {
    isDone = isSent;
    props.onClose();
  }

  function startAfresh() {
    if (!isDone) return;
    isDone = false;
    isSent = false;
    setRound((n) => n + 1);
  }

  return (
    <Modal
      open={props.open}
      onClose={close}
      afterClose={startAfresh}
      dismissable={false}
      labelledBy={titleId}
      frame
      class="mt-[7.5vh] w-full max-w-lg"
    >
      <div class="min-h-0 overflow-y-auto overscroll-contain">
        <ModalHeader class="items-start">
          <h2
            id={titleId}
            tabindex="-1"
            autofocus
            class="font-display text-text text-ui-lg leading-ui-tight rounded-ui-sm me-4 font-light"
          >
            Ask for help
          </h2>
          <ModalClose aria-label="Close" class="-m-2 size-10 shrink-0">
            ✕
          </ModalClose>
        </ModalHeader>
        <div class="px-4 pt-1 pb-4">{form()}</div>
      </div>
    </Modal>
  );
}

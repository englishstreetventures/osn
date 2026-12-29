import Button from "@cire/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import { Show } from "solid-js";

import type { EnquiryMoveState, MoveKept } from "../lib/enquiry-move";

const SENDER_LEFT =
  "person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one.";

/** What the couple can do about an enquiry whose sender may not read enquiries. */
export const SENDER_LEFT_ADVICE = `The ${SENDER_LEFT}`;

const keptWords = ({ kept, justNow }: MoveKept): string => {
  if (kept === "by_email") return "Nothing changed: this enquiry is still an email.";
  return justNow ? `Nothing changed: the ${SENDER_LEFT}` : SENDER_LEFT_ADVICE;
};

/**
 * The foot of an email enquiry's thread once its vendor takes enquiries in
 * Cire: that they do, and the button that moves the enquiry to a conversation.
 * An enquiry that stays an email says why in the same place. After a press that
 * takes the focus the button held, and is announced only as it lands.
 */
export default function EnquiryMove(props: {
  vendorName: string;
  state: EnquiryMoveState;
  onMove: () => void;
}) {
  const unchanged = () => (typeof props.state === "object" ? props.state : null);
  return (
    <div data-enquiry-move tabindex="-1" class="rounded-ui-sm">
      <Notice
        tone="info"
        size="sm"
        alert={unchanged()?.justNow === true}
        action={
          <Show when={!unchanged()}>
            <div class="mt-3">
              <Button
                variant="primary"
                size="sm"
                type="button"
                aria-disabled={props.state === "moving" ? "true" : undefined}
                onClick={() => props.onMove()}
              >
                {props.state === "moving" ? "Moving…" : "Move to a conversation"}
              </Button>
            </div>
          </Show>
        }
      >
        <span class="wrap-anywhere">
          {props.state === "offered" || props.state === "moving"
            ? `${props.vendorName} now takes enquiries in Cire.`
            : keptWords(props.state)}
        </span>
      </Notice>
    </div>
  );
}

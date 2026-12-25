import Button from "@cire/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import { Show } from "solid-js";

import type { EnquiryMoveState, MoveKept } from "../lib/enquiry-move";

const NOTHING_CHANGED = {
  by_email: "Nothing changed: this vendor still replies by email.",
  sender_left:
    "Nothing changed: the person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one.",
} satisfies Record<MoveKept["kept"], string>;

/**
 * The foot of an email enquiry's thread once its vendor takes enquiries in
 * Cire: that they do, and the button that moves the enquiry to a conversation.
 * A move that changed nothing says why in the same place, which takes the
 * focus the button held, and is announced only as it lands.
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
            : NOTHING_CHANGED[props.state.kept]}
        </span>
      </Notice>
    </div>
  );
}

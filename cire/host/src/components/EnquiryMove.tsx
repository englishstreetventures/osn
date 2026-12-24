import Button from "@cire/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import { Show } from "solid-js";

import type { EnquiryMoveState } from "../lib/enquiry-move";

/**
 * The foot of an email enquiry's thread once its vendor takes enquiries in
 * Cire: that they do, and the button that moves the enquiry to a conversation.
 * A move that found nothing to change says so in the same place, which takes
 * the focus the button held, and is announced only as it lands.
 */
export default function EnquiryMove(props: {
  vendorName: string;
  state: EnquiryMoveState;
  onMove: () => void;
}) {
  const unchanged = () => props.state === "just_unchanged" || props.state === "unchanged";
  return (
    <div data-enquiry-move tabindex="-1" class="rounded-ui-sm">
      <Notice
        tone="info"
        size="sm"
        alert={props.state === "just_unchanged"}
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
          {unchanged()
            ? "Nothing changed: this vendor still replies by email."
            : `${props.vendorName} now takes enquiries in Cire.`}
        </span>
      </Notice>
    </div>
  );
}

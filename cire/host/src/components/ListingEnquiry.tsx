import Button, { buttonClass, type ButtonSize } from "@cire/ui/button";
import { Chip } from "@shared/ui/ui/chip";
import { Show } from "solid-js";

import { followInApp, type InAppLink } from "../lib/link-click";

/**
 * What a listing offers on a plan without the vendor list: Enquire, or, once
 * the wedding has written to it, that it has, and the way to what was sent. A
 * co-host who can only look sees the second and never the first.
 */
export default function ListingEnquiry(props: {
  name: string;
  enquired: boolean;
  canEdit: boolean;
  size?: ButtonSize;
  enquiriesLink: InAppLink;
  onEnquire: () => void;
}) {
  return (
    <Show
      when={props.enquired}
      fallback={
        <Show when={props.canEdit}>
          <Button
            variant="primary"
            size={props.size}
            class="self-start"
            aria-label={`Enquire with ${props.name}`}
            onClick={() => props.onEnquire()}
          >
            Enquire
          </Button>
        </Show>
      }
    >
      <div class="flex flex-wrap items-center gap-3">
        <Chip>Enquired</Chip>
        <a
          href={props.enquiriesLink.href}
          aria-label={`See your enquiry with ${props.name}`}
          class={buttonClass({ variant: "link" })}
          onClick={(event) => followInApp(props.enquiriesLink)(event)}
        >
          See your enquiry
        </a>
      </div>
    </Show>
  );
}

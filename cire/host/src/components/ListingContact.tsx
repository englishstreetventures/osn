import { createAutoSize } from "@cire/ui/lib/auto-size";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { Match, Show, Switch } from "solid-js";

import type { ListingContact as Contact } from "../lib/directory-store";
import { VENDOR_GONE } from "../lib/enquiries-api";
import type { ListingRead } from "../lib/listing-read";
import HollowWait from "./HollowWait";

function Lines(props: Contact) {
  return (
    <div class="flex flex-col gap-1">
      <Show when={props.email}>{(email) => <span>{email()}</span>}</Show>
      <Show when={props.phone}>{(phone) => <span>{phone()}</span>}</Show>
    </div>
  );
}

/**
 * How to reach a vendor outside Cire, from the read its opened listing makes. The block
 * holds the height of its two lines from the start, whatever the answer, so
 * nothing under it moves when the answer lands; a longer one, at large text or
 * for a long address, opens the block to its height. For a vendor who has left
 * Cire it says that alone.
 */
export default function ListingContact(props: { read: ListingRead; gone: boolean }) {
  const size = createAutoSize();
  let block: HTMLDivElement | undefined;
  const retry = () => {
    block?.focus({ preventScroll: true });
    props.read.retry();
  };

  return (
    <div
      ref={(el) => {
        block = el;
        size.frame(el);
      }}
      tabindex="-1"
      class="rounded-ui-sm"
    >
      <div
        ref={size.content}
        class="text-text-muted text-ui-sm leading-ui-normal min-h-[calc(2lh+0.25rem)]"
      >
        <Switch
          fallback={
            <HollowWait says="Loading contact details…">
              <Lines email="hello@vendor.example" phone="02 5550 0100" />
            </HollowWait>
          }
        >
          <Match when={props.gone}>
            <Notice tone="info" size="inline" alert>
              {VENDOR_GONE}
            </Notice>
          </Match>
          <Match when={props.read.failed()}>
            <Notice
              tone="danger"
              size="inline"
              alert
              action={<NoticeAction onClick={retry}>Try again</NoticeAction>}
            >
              The rest of this listing didn't load.
            </Notice>
          </Match>
          <Match when={props.read.opened()}>
            {(now) => (
              <Show
                when={now().email || now().phone}
                fallback={<p>This vendor hasn't given an email or phone number.</p>}
              >
                <Lines email={now().email} phone={now().phone} />
              </Show>
            )}
          </Match>
        </Switch>
      </div>
    </div>
  );
}

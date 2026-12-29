import { createAutoSize } from "@cire/ui/lib/auto-size";
import { useAuth } from "@shared/rp-auth/solid";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { createSignal, Match, onCleanup, Show, Switch, untrack } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  freshListingContact,
  type ListingContact as Contact,
  readListingContact,
} from "../lib/directory-store";
import { EnquiryApiError } from "../lib/enquiries-api";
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
 * How to reach a vendor outside Cire, read as its listing opens. The block
 * holds the height of its two lines from the start, whatever the answer, so
 * nothing under it moves when the answer lands; a longer one, at large text or
 * for a long address, opens the block to its height.
 */
export default function ListingContact(props: { weddingId: string; listingId: string }) {
  const { authFetch } = useAuth();
  const [contact, setContact] = createSignal(
    untrack(() => freshListingContact(props.weddingId, props.listingId)),
  );
  const [failed, setFailed] = createSignal(false);
  const size = createAutoSize();
  let block: HTMLDivElement | undefined;
  let up = true;
  onCleanup(() => {
    up = false;
  });

  const ask = async (): Promise<Contact> => {
    const { weddingId, listingId } = props;
    const res = await authFetch(
      apiUrl(weddingPath(weddingId, `/directory/${encodeURIComponent(listingId)}/contact`)),
    );
    if (!res.ok) throw new EnquiryApiError(`contact_${res.status}`, res.status);
    return ((await res.json()) as { contact: Contact }).contact;
  };
  const read = async () => {
    try {
      const answer = await readListingContact(props.weddingId, props.listingId, ask);
      if (up) setContact(answer);
    } catch (err) {
      if (isAuthExpired(err) || (err instanceof EnquiryApiError && err.status === 401)) {
        return redirectToLogin();
      }
      if (up) setFailed(true);
    }
  };
  const retry = () => {
    block?.focus({ preventScroll: true });
    setFailed(false);
    void read();
  };
  if (untrack(contact) === null) void untrack(read);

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
          <Match when={failed()}>
            <Notice
              tone="danger"
              size="inline"
              alert
              action={<NoticeAction onClick={retry}>Try again</NoticeAction>}
            >
              This vendor's contact details didn't load.
            </Notice>
          </Match>
          <Match when={contact()}>
            {(now) => (
              <Show
                when={now().email || now().phone}
                fallback={<p>This vendor hasn't given an email or phone number.</p>}
              >
                <Lines {...now()} />
              </Show>
            )}
          </Match>
        </Switch>
      </div>
    </div>
  );
}

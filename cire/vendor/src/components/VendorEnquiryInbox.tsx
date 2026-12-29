import { detailLine } from "@cire/dietary/enquiry-details";
import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Loading from "@cire/ui/loading";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { Chip, type ChipTone } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, onSettled, Show } from "solid-js";

import type { VendorEnquiryListItem } from "../lib/enquiries-store";
import type { EnquiryInbox } from "../lib/enquiry-inbox";
import { formatMinor } from "../lib/money";
import { categoryLabel } from "../lib/service-categories";
function statusTone(status: VendorEnquiryListItem["status"]): ChipTone {
  switch (status) {
    case "open":
      return "pending";
    case "quoted":
      return "accent";
    case "closed":
      return "neutral";
  }
}

function shortDate(epochMs: number): string {
  const diffMins = Math.max(0, Math.floor((epochMilliseconds() - epochMs) / 60_000));
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}

interface VendorEnquiryInboxProps {
  /** The dashboard's inbox: the pages loaded so far outlive this component. */
  inbox: EnquiryInbox;
  onOpen: (enquiry: VendorEnquiryListItem) => void;
}

const ROW_CLASS = `${cardClass({ interactive: true, padding: "sm" })} w-full gap-1.5`;

export default function VendorEnquiryInbox(props: VendorEnquiryInboxProps) {
  onSettled(() => {
    void props.inbox.refresh();
  });
  const rows = () => props.inbox.rows();

  const rowButtons = new Map<string, HTMLButtonElement>();
  const [announcement, setAnnouncement] = createSignal("");
  const loadMore = async () => {
    const before = rows()?.length ?? 0;
    await props.inbox.loadMore();
    const after = rows();
    if (!after || after.length <= before) return;
    const added = after.length - before;
    setAnnouncement(added === 1 ? "1 more enquiry loaded" : `${added} more enquiries loaded`);
    rowButtons.get(after[before]!.id)?.focus();
  };

  return (
    <div class="flex flex-col gap-4">
      <h2 class="font-display text-text text-ui-lg leading-ui-tight font-light">Your inbox</h2>

      <output class="sr-only">{announcement()}</output>

      <Show when={rows() === null && !props.inbox.failed()}>
        <Loading label="Loading enquiries…" />
      </Show>

      <Show when={props.inbox.failed()}>
        <Notice tone="danger" alert>
          Could not load enquiries. Please refresh.
        </Notice>
      </Show>

      <Show when={rows()?.length === 0}>
        <EmptyState
          title="No enquiries yet"
          description="When a couple asks about one of your listings, their message lands here."
        />
      </Show>

      <Show when={(rows()?.length ?? 0) > 0}>
        <ul class="flex list-none flex-col gap-2 p-0">
          <For each={rows()}>
            {(item) => (
              <li>
                <button
                  type="button"
                  ref={(el) => rowButtons.set(item.id, el)}
                  onClick={() => props.onOpen(item)}
                  class={ROW_CLASS}
                >
                  <div class="flex items-center justify-between gap-3 max-[20rem]:flex-wrap">
                    <span class="font-body text-text min-w-0 truncate font-medium max-[20rem]:wrap-anywhere max-[20rem]:whitespace-normal">
                      {item.weddingName}
                    </span>
                    <Chip tone={statusTone(item.status)}>{item.status}</Chip>
                  </div>

                  <Show when={item.details}>
                    {(details) => (
                      <span class="font-body text-text-muted text-ui-sm line-clamp-6 wrap-anywhere">
                        {detailLine(details())}
                      </span>
                    )}
                  </Show>

                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Chip treatment="tag">{categoryLabel(item.category)}</Chip>
                    <Show when={item.quotedMinor != null && item.currency}>
                      <span class="font-body text-gold-ink text-ui-sm tabular-nums">
                        {formatMinor(item.quotedMinor!, item.currency!)}
                      </span>
                    </Show>
                    <time
                      datetime={epochMillisecondsToIso(item.lastMessageAt)}
                      class="font-body text-text-muted text-ui-xs ml-auto"
                    >
                      {shortDate(item.lastMessageAt)}
                    </time>
                  </div>
                </button>
              </li>
            )}
          </For>
        </ul>
        <Show when={props.inbox.nextCursor() !== null}>
          <Button
            variant="quiet"
            size="sm"
            class="self-start"
            aria-disabled={props.inbox.loadingMore() ? "true" : undefined}
            onClick={() => void loadMore()}
          >
            {props.inbox.loadingMore() ? "Loading…" : "Load more enquiries"}
          </Button>
        </Show>
      </Show>
    </div>
  );
}

import { detailLine } from "@cire/dietary/enquiry-details";
import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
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
import HollowWait from "./HollowWait";
import { PANE_HEADING } from "./PaneParts";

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

type EnquiryRowItem = Pick<
  VendorEnquiryListItem,
  "weddingName" | "status" | "details" | "category" | "quotedMinor" | "currency" | "lastMessageAt"
>;

function EnquiryRow(props: {
  enquiry: EnquiryRowItem;
  ref?: (el: HTMLButtonElement) => void;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-skeleton="text"
      ref={props.ref}
      onClick={() => props.onOpen()}
      class={ROW_CLASS}
    >
      <div class="flex items-center justify-between gap-3 max-[20rem]:flex-wrap">
        <span class="font-body text-text min-w-0 truncate font-medium max-[20rem]:wrap-anywhere max-[20rem]:whitespace-normal">
          {props.enquiry.weddingName}
        </span>
        <Chip data-skeleton="block" tone={statusTone(props.enquiry.status)}>
          {props.enquiry.status}
        </Chip>
      </div>

      <Show when={props.enquiry.details}>
        {(details) => (
          <span class="font-body text-text-muted text-ui-sm line-clamp-6 wrap-anywhere">
            {detailLine(details())}
          </span>
        )}
      </Show>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Chip data-skeleton="block" treatment="tag">
          {categoryLabel(props.enquiry.category)}
        </Chip>
        <Show when={props.enquiry.quotedMinor != null && props.enquiry.currency}>
          <span class="font-body text-gold-ink text-ui-sm tabular-nums">
            {formatMinor(props.enquiry.quotedMinor!, props.enquiry.currency!)}
          </span>
        </Show>
        <time
          datetime={epochMillisecondsToIso(props.enquiry.lastMessageAt)}
          class="font-body text-text-muted text-ui-xs ml-auto"
        >
          {shortDate(props.enquiry.lastMessageAt)}
        </time>
      </div>
    </button>
  );
}

const SAMPLE_NAMES = ["Amelia & James", "Priya & Tom", "Meadow Wedding"] as const;

/** The inbox's rows on their way, drawn hollow. */
export function InboxOutline() {
  const sampleOf = (weddingName: string): EnquiryRowItem => ({
    weddingName,
    status: "open",
    category: "venue",
    quotedMinor: null,
    currency: "AUD",
    lastMessageAt: epochMilliseconds(),
  });
  return (
    <ul class="flex list-none flex-col gap-2 p-0">
      <For each={SAMPLE_NAMES}>
        {(name) => (
          <li>
            <EnquiryRow enquiry={sampleOf(name)} onOpen={() => {}} />
          </li>
        )}
      </For>
    </ul>
  );
}

/** What heads the inbox, whatever is in it. */
export function InboxHeading() {
  return <h2 class={PANE_HEADING}>Your inbox</h2>;
}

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
      <InboxHeading />

      <output class="sr-only">{announcement()}</output>

      <Show when={rows() === null && !props.inbox.failed()}>
        <HollowWait says="Loading enquiries…">
          <InboxOutline />
        </HollowWait>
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
                <EnquiryRow
                  enquiry={item}
                  ref={(el) => rowButtons.set(item.id, el)}
                  onOpen={() => props.onOpen(item)}
                />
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

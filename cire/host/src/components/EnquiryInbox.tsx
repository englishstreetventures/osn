import Button from "@cire/ui/button";
import { createSelected } from "@cire/ui/lib/selected";
import { Chip, type ChipTone } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";

import { countedDay, localDay } from "../lib/days";
import type { EnquiryListItem } from "../lib/enquiries-store";
import { formatMinor } from "../lib/money";
import { categoryLabel } from "../lib/service-categories";
import { isReturning, returned } from "../lib/undo-delete";
import { enquiryKey } from "../lib/vendor-writes";

const monthAndDay = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const shortDate = (ms: number): string =>
  Number.isFinite(ms) ? monthAndDay.format(countedDay(localDay(ms))!) : "";

const STATUS_CHIP = {
  open: "Open",
  quoted: "Quoted",
  closed: "Closed",
} satisfies Record<EnquiryListItem["status"], string>;

const STATUS_TONE = {
  open: "pending",
  quoted: "accent",
  closed: "neutral",
} satisfies Record<EnquiryListItem["status"], ChipTone>;

interface EnquiryInboxProps {
  items: EnquiryListItem[];
  /** The wedding's currency; `null` until it is read, and no quote is printed. */
  currency: string | null;
  /** Whether this host can ask a vendor; the empty list says who can. */
  canEdit: boolean;
  /** The plan has no vendor list, so an enquiry starts from Browse alone. */
  listLocked?: boolean;
  onOpen: (id: string) => void;
  /** The open enquiry, when the view is showing the inbox and the thread side
   *  by side — the row needs to say which conversation is on screen. Absent on
   *  narrow layouts, where the inbox is never visible at the same time. */
  selectedId?: string | null;
  /** Another page follows the rows shown. */
  hasMore?: boolean;
  /** The next page is on its way. */
  loadingMore?: boolean;
  /** Fetch the next page; resolves once it has landed in `items` (or failed). */
  onLoadMore?: () => Promise<void>;
}

export default function EnquiryInbox(props: EnquiryInboxProps) {
  const isOpen = createSelected(() => props.selectedId);
  let list: HTMLUListElement | undefined;
  createEffect(
    () => ({ rows: props.items, focused: document.activeElement }),
    ({ focused }) => {
      if (document.activeElement !== document.body || !(focused instanceof HTMLElement)) return;
      if (list?.contains(focused)) focused.focus({ preventScroll: true });
    },
  );
  const rowButtons = new Map<string, HTMLButtonElement>();
  const [announcement, setAnnouncement] = createSignal("");
  const loadMore = async () => {
    const held = new Set(props.items.map(({ id }) => id));
    const newest = props.items[0]?.lastMessageAt ?? Number.POSITIVE_INFINITY;
    await props.onLoadMore?.();
    const added = props.items.filter(
      ({ id, lastMessageAt }) => !held.has(id) && lastMessageAt <= newest,
    );
    const [first] = added;
    if (!first) return;
    setAnnouncement(
      added.length === 1 ? "1 more enquiry loaded" : `${added.length} more enquiries loaded`,
    );
    rowButtons.get(first.id)?.focus();
  };

  return (
    <div class="flex flex-col gap-2">
      <output class="sr-only">{announcement()}</output>
      <Show
        when={props.items.length > 0}
        fallback={
          <Show when={!props.hasMore}>
            <EmptyState
              title="No enquiries yet"
              description={
                props.canEdit
                  ? `Ask a vendor from ${props.listLocked ? "" : "My vendors or "}Browse, and the conversation lands here.`
                  : "The wedding's owners and editors ask vendors, and the conversations land here."
              }
            />
          </Show>
        }
      >
        <ul ref={list} class="flex flex-col gap-1">
          <For each={props.items} keyed={(item) => item.id}>
            {(item) => (
              <li
                class={{
                  "row-return": isReturning(enquiryKey(item().id)),
                  "rounded-ui-field open-mark": isOpen(item().id),
                }}
                onAnimationEnd={(e) => {
                  if (e.target === e.currentTarget) returned(enquiryKey(item().id));
                }}
              >
                <button
                  type="button"
                  data-undo-key={enquiryKey(item().id)}
                  ref={(el) => rowButtons.set(untrack(item).id, el)}
                  onClick={() => props.onOpen(item().id)}
                  aria-current={isOpen(item().id) ? "true" : undefined}
                  class={[
                    "rounded-ui-field transition-ui-colors flex w-full flex-wrap items-center gap-3 border px-3 py-2 text-left duration-(--dur-fast) ease-(--ease-out)",
                    {
                      "border-gold-mark bg-gold/5": isOpen(item().id),
                      "border-border bg-surface/10 hover:bg-surface/20": !isOpen(item().id),
                    },
                  ]}
                >
                  <span class="text-text text-ui-base min-w-40 flex-1 font-medium wrap-anywhere max-[20rem]:min-w-[min(100%,10rem)]">
                    {item().vendorName}
                  </span>

                  <Chip treatment="tag">{categoryLabel(item().category)}</Chip>

                  <Chip tone={STATUS_TONE[item().status]}>{STATUS_CHIP[item().status]}</Chip>

                  <Show when={item().quotedMinor != null && props.currency !== null}>
                    <span class="text-text text-ui-sm">
                      {formatMinor(item().quotedMinor!, props.currency!, { wholeUnits: "exact" })}
                    </span>
                  </Show>

                  <Show when={shortDate(item().lastMessageAt)}>
                    {(date) => <span class="text-text-muted text-ui-sm shrink-0">{date()}</span>}
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.hasMore}>
        <Button
          variant="quiet"
          size="sm"
          class="self-start"
          aria-disabled={props.loadingMore ? "true" : undefined}
          onClick={() => void loadMore()}
        >
          {props.loadingMore ? "Loading…" : "Load more enquiries"}
        </Button>
      </Show>
    </div>
  );
}

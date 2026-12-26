import Button from "@cire/ui/button";
import { Show } from "solid-js";

import { isBooking } from "../lib/booking";
import { isReturning, returned } from "../lib/undo-delete";
import { statusWord } from "../lib/vendor-words";
import { vendorKey } from "../lib/vendor-writes";
import type { VendorRow } from "../lib/vendors-store";
import type { PickState } from "./Bench";

/** Book, on a tile or a row. The same button says that the booking is out. */
export function BookButton(props: {
  vendor: Pick<VendorRow, "id" | "name">;
  onBook: (click: MouseEvent) => void;
}) {
  const out = () => isBooking(props.vendor.id);
  const words = () => (out() ? "Booking…" : "Book");
  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      aria-label={`${words()} ${props.vendor.name}`}
      aria-disabled={out() ? "true" : undefined}
      onClick={(e) => {
        if (!out()) props.onBook(e);
      }}
    >
      {words()}
    </Button>
  );
}

/** They can still be booked at the quote the page shows. */
export const isBookable = (vendor: VendorRow): boolean =>
  vendor.quotedMinor !== null && vendor.status !== "booked" && vendor.status !== "declined";

/**
 * One candidate for a service, side by side with the others: their quote, how
 * far it is from what the couple set aside, their notes, and Book. The whole
 * tile is the press that opens them, through their name's button.
 */
export default function VendorTile(props: {
  vendor: VendorRow;
  pick: PickState;
  /** What the couple set aside for them, or `null` where that is not known. */
  estimateMinor: number | null;
  /** An amount in the wedding's currency; `null` until it is read, when no quote is shown. */
  money: ((minor: number) => string) | null;
  canEdit?: boolean;
  onBook: (click: MouseEvent) => void;
  onQuote: () => void;
}) {
  const key = () => vendorKey(props.vendor.id);
  const open = () => props.pick.id() === props.vendor.id;
  const quote = () => {
    const { quotedMinor } = props.vendor;
    return quotedMinor === null || !props.money ? null : props.money(quotedMinor);
  };
  const gap = () => {
    const { quotedMinor } = props.vendor;
    if (quotedMinor === null || props.estimateMinor === null || !props.money) return null;
    const over = quotedMinor - props.estimateMinor;
    if (over === 0) return "matches your estimate";
    return `${props.money(Math.abs(over))} ${over > 0 ? "over" : "under"} your estimate`;
  };
  const standing = () => {
    const { status, quotedMinor } = props.vendor;
    if (quotedMinor === null) return `${statusWord(status)}, no quote yet`;
    if (!props.money) return statusWord(status);
    return [status === "quoted" ? null : statusWord(status), gap()]
      .filter((part) => part !== null)
      .join(" · ")
      .replace(/^./, (first) => first.toUpperCase());
  };
  const acts = () => {
    if (!props.canEdit || !props.money) return null;
    if (isBookable(props.vendor)) return "book";
    return props.vendor.quotedMinor === null && props.vendor.status !== "booked" ? "quote" : null;
  };
  return (
    <li
      data-vendor={props.vendor.id}
      class={[
        "border-border/60 transition-ui-colors relative -mt-px -ml-px flex min-w-0 grow basis-44 flex-col gap-1 border-t border-l px-4 py-3 duration-(--dur-fast)",
        open() ? "bg-brand-wash" : "hover:bg-surface/60",
        { "row-return": isReturning(key()) },
      ]}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) returned(key());
      }}
    >
      <button
        type="button"
        data-pick={props.vendor.id}
        data-undo-key={key()}
        aria-expanded={open() ? "true" : "false"}
        dir="auto"
        onClick={(e) => props.pick.toggle(props.vendor.id, e)}
        class="text-text text-ui-base leading-ui-snug focus-visible:after:outline-focus w-full cursor-pointer text-left wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
      >
        {props.vendor.name}
      </button>
      <Show when={quote()}>
        {(amount) => (
          <p class="text-text text-ui-lg leading-ui-tight font-light wrap-anywhere">{amount()}</p>
        )}
      </Show>
      <Show when={standing()}>
        {(words) => <p class="text-text-muted text-ui-sm leading-ui-snug">{words()}</p>}
      </Show>
      <Show when={props.vendor.notes}>
        {(notes) => (
          <p
            dir="auto"
            class="text-text-muted text-ui-sm leading-ui-snug mt-1 line-clamp-3 text-left wrap-anywhere"
          >
            {notes()}
          </p>
        )}
      </Show>
      <Show when={acts()}>
        {(act) => (
          <div class="relative z-1 mt-auto self-start pt-2">
            <Show
              when={act() === "book"}
              fallback={
                <Button
                  variant="quiet"
                  size="sm"
                  type="button"
                  aria-label={`Add quote from ${props.vendor.name}`}
                  onClick={() => props.onQuote()}
                >
                  Add quote
                </Button>
              }
            >
              <BookButton vendor={props.vendor} onBook={props.onBook} />
            </Show>
          </div>
        )}
      </Show>
    </li>
  );
}

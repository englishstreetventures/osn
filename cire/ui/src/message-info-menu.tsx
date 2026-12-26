import { CopyGlyph } from "@shared/ui/ui/copy-glyph";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuHandle,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  type DropdownMenuHandleValue,
} from "@shared/ui/ui/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo } from "solid-js";

import { fullDateTime } from "./lib/message-time";
import { type MessageThreadItem, writerOf } from "./message-bubble";

/**
 * A message's info, opened by a right-click or from the keyboard (Shift and
 * F10, or the menu key). It says who sent the message and the whole date and
 * time, and offers "Copy text". Drawn in the shared menu's `accent`
 * look, so it reads as every other portal menu (host DESIGN.md §7).
 *
 * The thread decides when it opens and where; this module only draws it. It
 * is the house `DropdownMenu` with no trigger, anchored at the point the
 * thread hands it. It opens for each point the thread hands it with a
 * message, even the same coordinates on the message it has just closed for,
 * through the menu's handle as a trigger would, so focus lands on the panel
 * and the arrow keys move between its rows; `onClose` tells the thread it
 * has closed.
 * Keeping a trigger out is what lets the thread leave a phone's long press
 * and a right-click on selected words to the browser.
 *
 * A press outside it only closes it, as it does every house menu: the press
 * reaches nothing under it. Focus goes back to the message on Escape and
 * "Copy text" at once, and after a press outside once the menu has gone,
 * unless the press put focus somewhere itself, as a touch on a field does.
 * Tab closes it and moves on, as Tab would from the message. When the
 * thread takes its message away, it closes, and focus goes where
 * `returnFocusTo` says. While it is open it shows the message as the thread
 * hands it now, and keeps focus where it is.
 *
 * It renders where every house menu does: into the last open modal
 * `<dialog>`, else `<body>`.
 */

export interface MessageInfoMenuProps {
  /**
   * The message the menu is about, as it reads now. Null closes the menu: the
   * thread passes it once the menu has closed, or once the message has left
   * the thread.
   */
  message: MessageThreadItem | null;
  /**
   * Where it opens, in viewport pixels. Each point the thread hands it with a
   * message opens it, even the same coordinates.
   */
  at: { x: number; y: number };
  onClose: () => void;
  /**
   * Where focus goes back as the menu closes: the message's row, or, once
   * the message has gone, whatever the thread gives focus to instead.
   */
  returnFocusTo: () => HTMLElement | undefined;
  /** When the clipboard refuses: select the words so the reader can copy them. */
  onCopyRefused: () => void;
}

export default function MessageInfoMenu(props: MessageInfoMenuProps): JSX.Element {
  let menu!: DropdownMenuHandleValue;
  const keepMenu = (handle: DropdownMenuHandleValue) => {
    menu = handle;
  };

  const shown = createMemo(() => props.message !== null);
  createEffect(
    () => (shown() ? props.at : null),
    (at) => {
      if (at) menu.open(true);
      else menu.close();
    },
  );

  function copy() {
    const words = props.message?.body ?? "";
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard) {
      props.onCopyRefused();
      return;
    }
    clipboard.writeText(words).catch(() => props.onCopyRefused());
  }

  const who = () => {
    const message = props.message;
    if (!message) return "";
    const writer = writerOf(message);
    return message.undelivered ? `${writer} wrote, not delivered yet` : `${writer} sent`;
  };

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      modal="pointer"
      placement="bottom-start"
      gutter={2}
      shift={2}
      anchor={props.at}
    >
      <DropdownMenuHandle ref={keepMenu} />
      <DropdownMenuContent
        variant="accent"
        aria-label="Message info"
        class="max-w-[min(20rem,calc(100vw-1rem))]"
        finalFocus={props.returnFocusTo}
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel tone="identity" class="block wrap-anywhere">
            {who()}
            <span class="base:block base:text-ui-ink">
              {fullDateTime(props.message?.sentAt ?? Number.NaN)}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={copy}>
            <span class="base:flex base:items-center base:gap-2">
              <CopyGlyph />
              Copy text
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

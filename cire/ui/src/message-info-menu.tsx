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
  type DropdownMenuOpenChangeDetails,
} from "@shared/ui/ui/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { createEffect } from "solid-js";

import { fullDateTime } from "./lib/message-time";
import type { MessageThreadItem } from "./message-bubble";

/**
 * A message's info, opened by a right-click or from the keyboard (Shift and
 * F10, or the menu key). It says who sent the message and the whole date and
 * time, and offers "Copy text". Drawn in the shared menu's `accent`
 * look, so it reads as every other portal menu (host DESIGN.md §7).
 *
 * The thread decides when it opens and where; this module only draws it. It
 * is the house `DropdownMenu` with no trigger, open while there is a message
 * and anchored at the point the thread hands it, so it opens there. It opens
 * through the menu's handle, as a trigger would, so focus lands on the panel
 * and the arrow keys move between its rows. Keeping a trigger out is what
 * lets the thread leave a phone's long press and a right-click on selected
 * words to the browser.
 *
 * A press outside it only closes it, as it does every house menu: the press
 * reaches nothing under it. Focus goes back to the message when the menu
 * closes from inside it (Escape, "Copy text"), and is left where it is when a
 * press outside closed it or focus moved out of it.
 *
 * It renders where every house menu does: into the last open modal
 * `<dialog>`, else `<body>`.
 */

export interface MessageInfoMenuProps {
  /** The message the menu is about; the menu is open while there is one. */
  message: MessageThreadItem | null;
  /** Where it opens, in viewport pixels. */
  at: { x: number; y: number };
  onClose: () => void;
  /** Focus back to the message, as the menu closes. */
  onReturnFocus: () => void;
  /** When the clipboard refuses: select the words so the reader can copy them. */
  onCopyRefused: () => void;
}

const handsFocusBack = (details: DropdownMenuOpenChangeDetails) =>
  details.reason === "escape-key" ||
  details.reason === "item-press" ||
  (details.reason === "focus-out" && details.event instanceof KeyboardEvent);

export default function MessageInfoMenu(props: MessageInfoMenuProps): JSX.Element {
  let menu: DropdownMenuHandleValue | undefined;

  createEffect(
    () => props.message,
    (message) => {
      if (message) menu?.open(true);
      else menu?.close();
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
    if (message.undelivered) return "You wrote, not delivered yet";
    return message.from === "me" ? "You sent" : "They sent";
  };

  return (
    <DropdownMenu
      onOpenChange={(open, details) => {
        if (open) return;
        if (handsFocusBack(details)) props.onReturnFocus();
        props.onClose();
      }}
      modal="pointer"
      placement="right-start"
      gutter={2}
      shift={2}
      anchor={props.at}
    >
      <DropdownMenuHandle ref={(handle) => (menu = handle)} />
      <DropdownMenuContent variant="accent" aria-label="Message info" finalFocus="none">
        <DropdownMenuGroup>
          <DropdownMenuLabel tone="identity" class="block">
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

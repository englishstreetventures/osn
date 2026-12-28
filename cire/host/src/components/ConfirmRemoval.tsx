import Button from "@cire/ui/button";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { onSettled, Show } from "solid-js";

import { type RemovalKind, removalWords, shortName, statusOf } from "../lib/record-reply";
import type { ReplyEditor } from "../lib/reply-editor";

/**
 * Asks before a save deletes what a guest gave: which answers go with a no or a
 * maybe. It stands beside its form, never in it, and where nothing moves it: a
 * native dialog that is moved while open leaves the top layer, and is modal no
 * more. Draw it only while its form is open, so a save that lands at once takes
 * it away before focus goes back to the page.
 */
export default function ConfirmRemoval(props: {
  editor: ReplyEditor;
  /** The form is on screen, so there is something to ask about. */
  shown?: boolean;
  /** Save, with the list the host was shown. */
  onSave: (confirmed: readonly RemovalKind[]) => void;
  /** The dialog has closed and its exit has ended. */
  afterClose?: () => void;
}) {
  const view = () => props.editor.view();
  const reply = () => (statusOf(view().form) === "declined" ? "no" : "maybe");
  const title = () => `Record a ${reply()} for ${shortName(view().form)}?`;
  const confirming = heldWhileClosing(() => view().confirming);
  return (
    <Modal
      open={view().confirming !== null && props.shown !== false}
      onClose={() => props.editor.keepForm()}
      afterClose={() => props.afterClose?.()}
      label={title()}
      class="w-full max-w-md"
    >
      <Show when={confirming()}>
        {(kinds) => {
          let cancel: HTMLButtonElement | undefined;
          onSettled(() => {
            cancel?.focus();
          });
          return (
            <div class="flex flex-col gap-4">
              <p class="font-display text-text text-ui-md leading-ui-tight font-light wrap-anywhere">
                {title()}
              </p>
              <p class="font-body text-text-muted text-ui-sm leading-ui-normal wrap-anywhere">
                {removalWords(view().form, kinds())}
              </p>
              <div class="flex flex-wrap justify-end gap-2">
                <Button
                  ref={(el) => (cancel = el)}
                  variant="quiet"
                  type="button"
                  autofocus
                  onClick={() => props.editor.keepForm()}
                >
                  Cancel
                </Button>
                <Button variant="danger" type="button" onClick={() => props.onSave(kinds())}>
                  Record the {reply()}
                </Button>
              </div>
            </div>
          );
        }}
      </Show>
    </Modal>
  );
}

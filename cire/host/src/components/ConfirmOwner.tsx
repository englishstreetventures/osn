import Button from "@cire/ui/button";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Show } from "solid-js";

import { ROLE_COPY } from "../lib/wedding-roles";

/**
 * Asks before `handle` is made an owner, since an owner can remove the person
 * who added them. Open while `handle`, which carries no "@", is not null; the
 * caller closes it from either answer.
 */
export default function ConfirmOwner(props: {
  handle: string | null;
  onConfirm: (handle: string) => void;
  onCancel: () => void;
}) {
  const shown = heldWhileClosing(() => props.handle);
  return (
    <Modal
      open={props.handle !== null}
      onClose={() => props.onCancel()}
      label="Confirm adding an owner"
      class="w-full max-w-md"
    >
      <Show when={shown()}>
        {(name) => (
          <div class="flex flex-col gap-4">
            <p class="font-display text-text text-ui-md font-light">Add @{name()} as an owner?</p>
            <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
              {ROLE_COPY.owner.summary} You can change it back while you are an owner.
            </p>
            <div class="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" type="button" onClick={() => props.onCancel()}>
                Cancel
              </Button>
              <Button
                variant="primary"
                type="button"
                onClick={() => {
                  if (props.handle) props.onConfirm(props.handle);
                }}
              >
                Yes, add them as an owner
              </Button>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}

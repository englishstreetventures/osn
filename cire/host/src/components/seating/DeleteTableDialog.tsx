import Button from "@cire/ui/button";
import { Modal } from "@shared/ui/ui/modal";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, Show } from "solid-js";

import type { SeatingTable } from "../../lib/seating-api";

/** What deleting a table does to the guests at it, as the dialog says it. */
export function deleteTableWords(seated: number): string {
  const guests =
    seated === 0
      ? "Nobody sits at it."
      : `Its ${seated} ${seated === 1 ? "guest goes" : "guests go"} back to Not seated.`;
  return `${guests} ${seated === 0 ? "Undo brings it back." : "Undo brings the table back, with them in their seats."}`;
}

/**
 * The one question before a table goes, from List or the floor alike: its
 * name, how many guests it sends back to Not seated, and that Undo brings
 * it back with them in their seats. Keep is first and takes focus; Delete
 * is the danger button and reads "Deleting…" while the request runs, when
 * neither button answers.
 */
export default function DeleteTableDialog(props: {
  /** The table asked about, or `null` while the dialog is closed. */
  table: SeatingTable | null;
  seated: number;
  /** Deletes the table; the dialog closes when it settles, either way. */
  onDelete: (table: SeatingTable) => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  const heading = createUniqueId();
  const [busy, setBusy] = createSignal(false);
  const [shown, setShown] = createSignal<SeatingTable | null>(null);
  const current = () => props.table ?? shown();

  const close = () => {
    if (busy()) return;
    props.onClose();
  };

  async function confirm() {
    const table = props.table;
    if (!table || busy()) return;
    setShown(table);
    setBusy(true);
    try {
      await props.onDelete(table);
    } finally {
      setBusy(false);
      props.onClose();
    }
  }

  return (
    <Modal
      open={props.table !== null}
      onClose={close}
      afterClose={() => setShown(null)}
      labelledBy={heading}
      class="w-full max-w-md"
    >
      <Show when={current()}>
        {(table) => (
          <div class="flex flex-col gap-4" data-delete-table>
            <h2 id={heading} class="font-display text-text text-ui-md font-light">
              {`Delete ${table().name}?`}
            </h2>
            <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
              {deleteTableWords(props.seated)}
            </p>
            <div class="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" type="button" disabled={busy()} onClick={close} autofocus>
                Keep
              </Button>
              <Button
                variant="danger"
                type="button"
                disabled={busy()}
                onClick={() => void confirm()}
              >
                {busy() ? "Deleting…" : "Delete"}
              </Button>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}

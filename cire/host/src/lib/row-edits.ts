import { type Accessor, createSignal } from "solid-js";

/**
 * What a save came to: `saved`, or why not, in words for the form. `null` when
 * there is nothing to say, because the page is leaving for sign-in.
 */
export type SaveResult = "saved" | { refused: string | null };

/** One row being edited: what it held when its form opened, and what the form holds now. */
export interface RowEdit<Row, Words> {
  /** The row as it was when the form opened. Changes are counted from this. */
  readonly opened: Row;
  words: Accessor<Words>;
  type: (change: Partial<Words>) => void;
  saving: Accessor<boolean>;
  refusal: Accessor<string | null>;
  /** Run a save. A second one while the first is out is not sent. */
  save: (send: () => Promise<SaveResult>) => Promise<boolean>;
}

export function createRowEdit<Row, Words extends object>(
  opened: Row,
  typed: Words,
): RowEdit<Row, Words> {
  const [held, setHeld] = createSignal<{ now: Words }>({ now: typed });
  const [saving, setSaving] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  return {
    opened,
    words: () => held().now,
    type: (change) => setHeld(({ now }) => ({ now: { ...now, ...change } })),
    saving,
    refusal,
    async save(send) {
      if (saving()) return false;
      setSaving(true);
      setRefusal(null);
      const result = await send();
      setSaving(false);
      if (result === "saved") return true;
      setRefusal(result.refused);
      return false;
    },
  };
}

/**
 * The open edits of a list, by row id. Held above the list, so what is typed
 * outlives a row that is drawn again: moved to another group, deleted and
 * taken back, or gone while the list is read. `close` given an edit closes only
 * that one, so a newer edit of the row stays open.
 */
export function createRowEdits<Edit>() {
  const [open, setOpen] = createSignal<ReadonlyMap<string, Edit>>(new Map());
  return {
    of: (id: string) => open().get(id),
    open: (id: string, edit: Edit) => setOpen((edits) => new Map(edits).set(id, edit)),
    close: (id: string, edit?: Edit) =>
      setOpen((edits) => {
        if (edit && edits.get(id) !== edit) return edits;
        const rest = new Map(edits);
        rest.delete(id);
        return rest;
      }),
  };
}

/** Why cire-api turned an edit down, from its status. */
export function editRefusal(status: number, noun: "vendor" | "task"): string {
  return status === 404
    ? `Someone else on the wedding removed this ${noun}.`
    : "Couldn't save those changes. Try again.";
}

/** "That name is 3 characters too long. Shorten it to save.", or `null` when it fits. */
export function tooLong(
  text: string,
  max: number,
  said: { is: string; shorten: string },
): string | null {
  const over = text.length - max;
  if (over <= 0) return null;
  return `${said.is} ${over} ${over === 1 ? "character" : "characters"} too long. ${said.shorten} to save.`;
}

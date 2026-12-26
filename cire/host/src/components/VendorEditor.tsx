import { toast } from "@shared/toast";
import { onCleanup, untrack } from "solid-js";

import type { QuoteEntry } from "../lib/quote-entry";
import type { RowEdit, SaveResult } from "../lib/row-edits";
import {
  changesSince,
  type VendorChanges,
  type VendorWords,
  wordsOf,
  wordsRefusal,
} from "../lib/vendor-words";
import type { VendorRow } from "../lib/vendors-store";
import RowEditor from "./RowEditor";
import VendorFields from "./VendorFields";

export interface VendorEdit extends RowEdit<VendorRow, VendorWords> {
  quote: QuoteEntry;
}

interface VendorEditorProps {
  edit: VendorEdit;
  editKey: string;
  currency: string | null;
  /** Send the changes; called only when there are some. */
  onSave: (changes: VendorChanges) => Promise<SaveResult>;
  onClose: () => void;
}

/**
 * A vendor's details, edited under the button that opened them. Only what
 * changed is sent. A save refused once the form is out of sight says so in a
 * toast, and the form keeps the reason for when it is opened again.
 */
export default function VendorEditor(props: VendorEditorProps) {
  let up = true;
  onCleanup(() => {
    up = false;
  });
  const { name } = untrack(() => props.edit.opened);

  const attempt = async (): Promise<SaveResult> => {
    const { opened, words, quote } = props.edit;
    const typed = words();
    const refused = wordsRefusal(typed);
    if (refused) return { refused };
    const read = await quote.read("save");
    if ("refused" in read) return read;
    const changes = changesSince(opened, typed, read.minor);
    return Object.keys(changes).length === 0 ? "saved" : props.onSave(changes);
  };
  const send = async (): Promise<SaveResult> => {
    const result = await attempt();
    if (!up && result !== "saved" && result.refused) toast.error(`${name}: ${result.refused}`);
    return result;
  };

  return (
    <RowEditor
      label={`Edit ${props.edit.opened.name}`}
      editKey={props.editKey}
      edit={props.edit}
      send={send}
      onClose={props.onClose}
    >
      <VendorFields
        words={props.edit.words()}
        onType={props.edit.type}
        quote={props.edit.quote}
        currency={props.currency}
        saving={props.edit.saving()}
        storedEmail={wordsOf(props.edit.opened).email}
      />
    </RowEditor>
  );
}

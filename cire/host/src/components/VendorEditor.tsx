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

/** A vendor's details, edited under its row. Only what changed is sent. */
export default function VendorEditor(props: VendorEditorProps) {
  const send = async (): Promise<SaveResult> => {
    const { opened, words, quote } = props.edit;
    const typed = words();
    const refused = wordsRefusal(typed);
    if (refused) return { refused };
    const read = await quote.read("save");
    if ("refused" in read) return read;
    const changes = changesSince(opened, typed, read.minor);
    return Object.keys(changes).length === 0 ? "saved" : props.onSave(changes);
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
        size="form-compact"
        words={props.edit.words()}
        onType={props.edit.type}
        quote={props.edit.quote}
        currency={props.currency}
        held={props.edit.saving()}
        storedEmail={wordsOf(props.edit.opened).email}
      />
    </RowEditor>
  );
}

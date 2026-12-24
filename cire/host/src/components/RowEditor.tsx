import Button from "@cire/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { flush, Show } from "solid-js";

import { ROW_FORM_CLASS } from "../lib/form-field";
import type { RowEdit, SaveResult } from "../lib/row-edits";
import { haptic } from "../lib/touch-feedback";

interface RowEditorProps {
  /** The form's name: "Edit Bower & Bloom". */
  label: string;
  /** The row's Edit control carries this as `data-edit-key`, so closing can hand focus back to it. */
  editKey: string;
  edit: Pick<RowEdit<unknown, object>, "saving" | "refusal" | "save">;
  /** Send what changed. */
  send: () => Promise<SaveResult>;
  onClose: () => void;
  /** The fields. */
  children: JSX.Element;
}

const wrongField = (form: HTMLFormElement) =>
  [...form.elements].find(
    (el): el is HTMLInputElement =>
      el instanceof HTMLInputElement && el.dataset.stored !== el.value && !el.validity.valid,
  );

/**
 * A row's edit form, opened under the row by its Edit control. It stays open
 * while the save is out, and on a refusal, with the reason in it, so what was
 * typed is never lost. Cancel waits for a save that is out, so a refusal always
 * has a form to show in; Save and Cancel hand focus back to Edit.
 */
export default function RowEditor(props: RowEditorProps) {
  let form: HTMLFormElement | undefined;

  const close = () => {
    const active = document.activeElement;
    const focusWasHere = !active || active === document.body || !!form?.contains(active);
    const { editKey } = props;
    props.onClose();
    flush();
    if (!focusWasHere) return;
    document
      .querySelector<HTMLElement>(`[data-edit-key="${CSS.escape(editKey)}"]`)
      ?.focus({ preventScroll: true });
  };

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const { edit, send } = props;
    const wrong = form && wrongField(form);
    if (wrong) {
      haptic("reject");
      wrong.reportValidity();
      return;
    }
    if (await edit.save(send)) {
      haptic("commit");
      close();
    } else if (edit.refusal()) {
      haptic("reject");
    }
  };

  return (
    <form
      ref={(el) => (form = el)}
      aria-label={props.label}
      aria-busy={props.edit.saving() ? "true" : undefined}
      novalidate
      onSubmit={submit}
      class={ROW_FORM_CLASS}
    >
      {props.children}
      <Show when={props.edit.refusal()}>
        {(refusal) => (
          <Notice tone="danger" size="sm" alert class="w-full">
            {refusal()}
          </Notice>
        )}
      </Show>
      <div class="flex w-full items-center gap-2 max-[20rem]:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          aria-disabled={props.edit.saving() ? "true" : undefined}
        >
          {props.edit.saving() ? "Saving…" : "Save"}
        </Button>
        <Button
          variant="quiet"
          size="sm"
          aria-disabled={props.edit.saving() ? "true" : undefined}
          onClick={() => {
            if (!props.edit.saving()) close();
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

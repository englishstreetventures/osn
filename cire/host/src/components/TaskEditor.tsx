import Button from "@cire/ui/button";
import { useAuth } from "@shared/rp-auth/solid";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { flush, Show, untrack } from "solid-js";

import { redirectToLogin } from "../lib/api";
import { optionalLabel } from "../lib/optional-label";
import { editRefusal, type RowEdit, type SaveResult, tooLong } from "../lib/row-edits";
import { patchTask, type TaskPatch } from "../lib/task-patch";
import type { TaskRow } from "../lib/tasks-store";
import RowEditor from "./RowEditor";

const MAX_TITLE_CHARS = 200;

export interface TaskWords {
  title: string;
  /** `YYYY-MM-DD`, or empty for none. */
  due: string;
}

export type TaskEdit = RowEdit<TaskRow, TaskWords>;

interface TaskEditorProps {
  weddingId: string;
  edit: TaskEdit;
  editKey: string;
  onClose: () => void;
}

/**
 * A task's title and due date, edited under its row. Each is sent only when it
 * changed: a date sent with a new title would stop the task following the
 * wedding's month and events.
 */
export default function TaskEditor(props: TaskEditorProps) {
  const { authFetch } = useAuth();
  let dueField: HTMLInputElement | undefined;
  const dueAtOpening = untrack(() => props.edit.words().due);

  const send = async (): Promise<SaveResult> => {
    const { opened, words } = props.edit;
    const title = words().title.trim();
    if (title === "") return { refused: "A task needs a title." };
    const long = tooLong(title, MAX_TITLE_CHARS, { is: "That title is", shorten: "Shorten it" });
    if (long) return { refused: long };
    const due = words().due || null;
    const patch: TaskPatch = {};
    if (words().title !== opened.title && title !== opened.title) patch.title = title;
    if (due !== opened.dueAt) patch.dueAt = due;
    if (Object.keys(patch).length === 0) return "saved";
    const result = await patchTask(authFetch, props.weddingId, opened.id, patch);
    if (result.ok) return "saved";
    if (result.reason === "signed_out") {
      redirectToLogin();
      return { refused: null };
    }
    return { refused: editRefusal(result.status, "task") };
  };

  const clearDue = () => {
    if (!dueField) return;
    dueField.value = "";
    props.edit.type({ due: "" });
    flush();
    dueField.focus();
  };

  return (
    <RowEditor
      label={`Edit ${props.edit.opened.title}`}
      editKey={props.editKey}
      edit={props.edit}
      send={send}
      onClose={props.onClose}
    >
      <Field label="Task" class="min-w-48 flex-1">
        {(field) => (
          <Input
            size="form-compact"
            {...field}
            readonly={props.edit.saving()}
            value={props.edit.words().title}
            onInput={(e) => props.edit.type({ title: e.currentTarget.value })}
          />
        )}
      </Field>
      <div class="flex items-end gap-3">
        <Field label={optionalLabel("Due")}>
          {(field) => (
            <Input
              size="form-compact"
              {...field}
              ref={(el) => (dueField = el)}
              type="date"
              readonly={props.edit.saving()}
              // WARNING: seeded once. Writing back the "" a half-typed date reads as would wipe the parts still there.
              value={dueAtOpening}
              onInput={(e) => props.edit.type({ due: e.currentTarget.value })}
            />
          )}
        </Field>
        <Show when={props.edit.words().due && !props.edit.saving()}>
          <div class="flex h-8.5 items-center">
            <Button variant="subtle" size="sm" onClick={clearDue}>
              Clear date
            </Button>
          </div>
        </Show>
      </div>
    </RowEditor>
  );
}

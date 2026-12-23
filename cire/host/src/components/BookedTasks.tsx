import Button from "@cire/ui/button";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { ROW_FORM_CLASS } from "../lib/form-field";
import type { TaskRow } from "../lib/tasks-store";

/**
 * Asked under a vendor who has just been booked: the starter tasks this may
 * finish, none of them ticked. A tick marks its task done, and untick undoes it.
 */
export default function BookedTasks(props: {
  /** As they were when the offer was made, so a ticked one stays listed. */
  tasks: TaskRow[];
  isDone: (taskId: string) => boolean;
  /** Resolves to whether it was saved. */
  onTick: (task: TaskRow, done: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  const [refused, setRefused] = createSignal(false);
  const tick = async (task: TaskRow, done: boolean) => {
    setRefused(false);
    if (!(await props.onTick(task, done))) setRefused(true);
  };
  return (
    <fieldset class={`${ROW_FORM_CLASS} m-0 flex-col border-y-0 border-r-0 py-0 pr-0`}>
      <legend class="sr-only">Tasks this booking may finish</legend>
      <p class="text-text text-ui-sm max-w-prose">
        Booked. Tick a task on your checklist if this finishes it.
      </p>
      <div class="flex flex-col gap-2">
        <For each={props.tasks}>
          {(task) => (
            <Checkbox
              box="native"
              size="sm"
              checked={props.isDone(task.id)}
              onChange={(done) => void tick(task, done)}
              label={<span class="wrap-anywhere">{task.title}</span>}
            />
          )}
        </For>
      </div>
      <Show when={refused()}>
        <Notice size="inline" tone="danger" alert>
          Couldn't update that task. Try again.
        </Notice>
      </Show>
      <Button variant="quiet" size="sm" type="button" onClick={() => props.onClose()}>
        {props.tasks.some((task) => props.isDone(task.id)) ? "Done" : "Not now"}
      </Button>
    </fieldset>
  );
}

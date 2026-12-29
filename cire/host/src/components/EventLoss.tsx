import Button from "@cire/ui/button";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js";

import { counted } from "../lib/counted";
import type { ScheduleQuestion } from "../lib/schedule-editor";
import { isolated } from "../lib/short-name";
import { type ChangeChoice, LinkedTasksChoice } from "./ChangePreview";

const some = (n: number | undefined, one: string, many?: string): string | null =>
  n ? counted(n, one, many) : null;

/**
 * The one question before a change that loses something is stored: a save that
 * takes away words the event had, or a delete. It names what goes, where a
 * deleted event can be brought back from, and asks whether checklist tasks tied
 * to it go too.
 */
export default function EventLoss(props: {
  question: ScheduleQuestion | null;
  /** The event has a photo, which a delete takes. */
  photo: boolean;
  /** Nothing else is on the list. */
  only: boolean;
  onAnswer: (choice: ChangeChoice | null) => void;
}) {
  const shown = heldWhileClosing(() =>
    props.question ? { ...props.question, photo: props.photo, only: props.only } : null,
  );
  const heading = createUniqueId();
  const [removeTasks, setRemoveTasks] = createSignal(false);
  createEffect(
    () => props.question,
    (question) => {
      if (question) setRemoveTasks(false);
    },
  );
  const deletes = () => shown()?.kind === "delete";
  const tasks = () => shown()?.preview.plan.linkedTasks ?? [];
  const goes = (): string[] => {
    const asked = shown();
    if (!asked) return [];
    if (asked.kind === "save") return asked.preview.warnings;
    const { invitationRemoves, replyRemoves, budgetLinesLost, warnings } = asked.preview;
    const perGuest = some(budgetLinesLost, "budget item");
    return [
      some(invitationRemoves, "invitation"),
      some(replyRemoves, "reply", "replies"),
      asked.photo ? "Its photo" : null,
      perGuest && `Its guest count on ${perGuest} priced per guest, which does not come back`,
      ...warnings,
    ].filter((line) => line !== null);
  };
  const answer = () =>
    props.onAnswer({ removeLinkedTasks: removeTasks() ? tasks().map(({ id }) => id) : [] });
  return (
    <Modal
      open={props.question !== null}
      onClose={() => props.onAnswer(null)}
      labelledBy={heading}
      class="w-full max-w-md"
    >
      <div class="flex flex-col gap-4">
        <h2
          id={heading}
          class="font-display text-text text-ui-md leading-ui-tight font-light wrap-anywhere"
        >
          {deletes() ? "Delete" : "Save"} {isolated(shown()?.name.trim() || "this event")}?
        </h2>
        <p class="text-text-muted text-ui-sm leading-ui-normal">
          {deletes()
            ? `This takes ${shown()?.only ? "your only event" : "the event"} off your invite, with its details and any questions you ask its guests.`
            : `Saving ${shown()?.preview.loses === undefined ? "may take" : "takes"} away something you had${goes().length > 0 ? ":" : "."}`}
        </p>
        <Show when={goes().length > 0}>
          <Show when={deletes()}>
            <p class="text-text-muted text-ui-sm leading-ui-normal -mb-2">These go too:</p>
          </Show>
          <ul class="text-text text-ui-sm leading-ui-snug flex list-disc flex-col gap-1.5 pl-5 wrap-anywhere">
            <For each={goes()}>{(line) => <li>{line}</li>}</For>
          </ul>
        </Show>
        <Show when={deletes()}>
          <p class="text-text-muted text-ui-sm leading-ui-normal">
            You can bring it back from Change history, under Spreadsheet, but without its photo, its
            questions, its replies or its seating.
          </p>
        </Show>
        <Show when={tasks().length > 0 && shown()}>
          {(asked) => (
            <LinkedTasksChoice
              plan={asked().preview.plan}
              tasks={tasks()}
              remove={removeTasks()}
              onChange={setRemoveTasks}
            />
          )}
        </Show>
        <div class="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" type="button" autofocus onClick={() => props.onAnswer(null)}>
            Cancel
          </Button>
          <Button variant={deletes() ? "danger" : "primary"} type="button" onClick={answer}>
            {deletes() ? "Delete event" : "Save"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

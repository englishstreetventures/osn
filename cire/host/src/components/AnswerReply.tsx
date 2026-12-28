import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { createEffect, createMemo, createSignal, onSettled, Show, untrack } from "solid-js";

import type { RemovalKind } from "../lib/record-reply";
import type { ReadFailure, ReplyEditor } from "../lib/reply-editor";
import ConfirmRemoval from "./ConfirmRemoval";
import HollowWait from "./HollowWait";
import RecordReplyForm, { ReplyFormSample } from "./RecordReplyForm";

interface AnswerReplyProps {
  editor: ReplyEditor;
  /** Whose reply it is, for the group's name. */
  name: string;
  compact: boolean;
  /** Whether someone else in the household is coming to this event. */
  othersComing: boolean;
  /** Move focus here as it is drawn: the host has just opened it. */
  focus: boolean;
  onSave: (confirmed?: readonly RemovalKind[]) => void;
  onCancel: () => void;
}

type Phase = "waiting" | "form" | ReadFailure;

/**
 * One guest's reply, opened under their line on the Answers page. The page
 * knows only the guest's name, not what is on file, so `RecordReplyForm` is
 * drawn once the reply has been read, and nothing can be saved before that.
 * The group round it takes the focus while there is no field to hold it.
 */
export default function AnswerReply(props: AnswerReplyProps) {
  const view = () => props.editor.view();
  const phaseNow = createMemo((): Phase => {
    if (view().form.read !== null) return "form";
    return view().unread ?? "waiting";
  });
  const [phase, setPhase] = createSignal<Phase>(untrack(phaseNow));
  const failure = () => {
    const now = phase();
    return typeof now === "string" ? null : now;
  };
  let group: HTMLDivElement | undefined;

  const settleFocus = () => {
    const status = group?.querySelector<HTMLElement>("select");
    const hollow = status?.closest("[data-skeleton-outline]");
    (status && !hollow ? status : group)?.focus({ preventScroll: true });
  };

  onSettled(() => {
    if (untrack(() => props.focus)) settleFocus();
  });

  createEffect(
    phaseNow,
    (next) => {
      const held = group?.contains(document.activeElement) === true;
      if (held) group?.focus({ preventScroll: true });
      setPhase(next);
      if (!held) return;
      queueMicrotask(() => {
        if (document.activeElement === group) settleFocus();
      });
    },
    { defer: true },
  );

  return (
    <div
      ref={(el) => (group = el)}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset is named by a legend, and this box shows no name.
      role="group"
      aria-label={`Reply for ${props.name}`}
      tabindex="-1"
      class="mt-2 rounded-sm"
    >
      <Show when={phase() === "waiting"}>
        <HollowWait says="Loading this reply…">
          <ReplyFormSample opened={props.editor.opened} compact={props.compact} />
        </HollowWait>
      </Show>
      <Show when={failure()}>
        {(why) => (
          <Notice
            tone="warn"
            size="sm"
            alert
            action={
              <span class="flex gap-4">
                <Show when={why().retry}>
                  <NoticeAction onClick={() => props.editor.retry()}>Try again</NoticeAction>
                </Show>
                <NoticeAction onClick={() => props.onCancel()}>Cancel</NoticeAction>
              </span>
            }
          >
            {why().text ?? "This reply could not be loaded."}
          </Notice>
        )}
      </Show>
      <Show when={phase() === "form"}>
        <RecordReplyForm
          editor={props.editor}
          compact={props.compact}
          othersComing={props.othersComing}
          onSave={props.onSave}
          onCancel={props.onCancel}
        />
        <ConfirmRemoval editor={props.editor} onSave={props.onSave} />
      </Show>
    </div>
  );
}

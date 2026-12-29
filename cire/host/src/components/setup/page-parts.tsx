import Button from "@cire/ui/button";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, onSettled, Show, untrack } from "solid-js";

import type { WeddingSettings } from "../../lib/settings-store";
import { haptic } from "../../lib/touch-feedback";
import { whenNoModalOpen } from "../../lib/when-no-modal";
import PanelLoading from "../PanelLoading";
import type { Pressed, SetupSession } from "./setup-session";

/** What every page of setup is given. */
export interface SetupPageProps {
  session: SetupSession;
}

/** A page's column: the width a question and its fields read well at. */
export const PAGE_CLASS = "flex max-w-120 flex-col gap-6";

/** The plans' column, wide enough for three cards. */
export const WIDE_PAGE_CLASS = "flex max-w-240 flex-col gap-6";

/** A line under a page's fields: what an answer does, or what comes next. */
export const LINE_CLASS = "font-body text-text-muted text-ui-sm leading-ui-snug";

/**
 * A page's question: how far the couple are, its one `<h1>`, and why it is
 * asked. The `<h1>` takes focus as it is drawn, once no dialog is open or
 * closing, and names the document. It draws no ring, being nothing to press.
 */
export function Question(props: SetupPageProps & { heading: string; children?: JSX.Element }) {
  let heading!: HTMLHeadingElement;
  let drawn = true;
  onSettled(() => {
    // WARNING: wait a task: the palette gives focus back in a microtask after its element has gone.
    setTimeout(() => {
      if (!drawn) return;
      whenNoModalOpen(() => {
        if (drawn) heading.focus();
      });
    });
    return () => {
      drawn = false;
    };
  });
  createEffect(
    () => props.heading,
    (title) => {
      document.title = title;
    },
  );
  return (
    <header class="flex flex-col gap-2">
      <p id="setup-step" class={`${LINE_CLASS} tabular-nums`}>
        Step {props.session.step()}
        <Show when={props.session.total()}>{(total) => <> of {total()}</>}</Show>
      </p>
      <h1
        ref={heading}
        tabindex="-1"
        aria-describedby="setup-step"
        class="font-display text-text text-ui-xl leading-ui-tight self-start font-light text-balance outline-none"
      >
        {props.heading}
      </h1>
      <Show when={props.children}>
        <div class="font-body text-text-muted text-ui-base leading-ui-normal flex max-w-prose flex-col gap-2 text-pretty">
          {props.children}
        </div>
      </Show>
    </header>
  );
}

/** The page's buttons, and what is wrong with the last press beneath them. In a
 *  narrow window it stays at the window's foot while the page runs past it. */
export function Foot(props: { error: string | null; note?: JSX.Element; children: JSX.Element }) {
  return (
    <div data-setup-foot class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-x-6 gap-y-3">{props.children}</div>
      {props.note}
      <Show when={props.error}>
        {(message) => (
          <Notice tone="danger" size="inline" alert>
            {message()}
          </Notice>
        )}
      </Show>
    </div>
  );
}

/** The button that sends a page. While its save runs it says so and keeps focus.
 *  `form` is the id of the form it sends, where it stands outside it. */
export function GoOn(props: { busy: boolean; label: string; busyLabel?: string; form?: string }) {
  return (
    <Button
      type="submit"
      variant="primary"
      form={props.form}
      aria-busy={props.busy ? "true" : undefined}
    >
      {props.busy ? (props.busyLabel ?? "Saving…") : props.label}
    </Button>
  );
}

/** The quieter answer beside it. It cannot be pressed while setup finishes, and
 *  keeps the focus it has. */
export function Skip(
  props: SetupPageProps & { busy: boolean; onPress: () => void; children: JSX.Element },
) {
  const isRefused = () => !props.busy && props.session.frame() !== "open";
  return (
    <Button
      variant="subtle"
      type="button"
      aria-busy={props.busy ? "true" : undefined}
      aria-disabled={isRefused() ? "true" : undefined}
      onClick={() => props.onPress()}
    >
      {props.busy ? "Saving…" : props.children}
    </Button>
  );
}

/**
 * One save at a time. `run` does nothing while another runs, and shows the
 * sentence its work answers, if any; `busy` names the button that was pressed.
 */
export function createSave() {
  const [busy, setBusy] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  let running = false;
  const run = async (button: string, work: () => Promise<Pressed>): Promise<void> => {
    if (running) return;
    running = true;
    setBusy(button);
    setError(null);
    let failed: Pressed;
    try {
      failed = await work();
    } finally {
      running = false;
      setBusy(null);
    }
    if (failed === "left") return;
    setError(failed?.message ?? null);
    haptic(failed === null ? "commit" : "reject");
  };
  return { busy, error, run };
}

/** Focuses the control called `name` in the form a press came from. */
export const focusField = (form: HTMLFormElement, name: string): void =>
  form.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();

/** Draws a page's form once the saved answers are read, from the answers as they
 *  were then: a save that lands does not draw it again. */
export function Answers(
  props: SetupPageProps & { children: (saved: WeddingSettings) => JSX.Element },
) {
  return (
    <Show
      when={props.session.profile() !== null}
      fallback={
        <Show
          when={props.session.unread()}
          fallback={<PanelLoading says="Loading your answers…" />}
        >
          <Notice
            tone="danger"
            alert
            data-ends-in-action
            action={
              <NoticeAction onClick={() => void props.session.readProfile()}>
                Try again
              </NoticeAction>
            }
          >
            Could not read what you have saved so far. Check your connection.
          </Notice>
        </Show>
      }
    >
      {untrack(() => props.children(props.session.profile()!))}
    </Show>
  );
}

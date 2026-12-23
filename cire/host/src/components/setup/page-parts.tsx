import Button from "@cire/ui/button";
import Loading from "@cire/ui/loading";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, onSettled, Show, untrack } from "solid-js";

import type { WeddingSettings } from "../../lib/settings-store";
import { haptic } from "../../lib/touch-feedback";
import { whenNoModalOpen } from "../../lib/when-no-modal";
import type { Refused, SetupSession } from "./setup-session";

/** What every page of setup is given. */
export interface SetupPageProps {
  session: SetupSession;
}

export const PAGE_CLASS = "flex flex-col gap-6";

/**
 * A page's question: its one `<h1>`, and why it is asked. It takes focus as it
 * is drawn, once no dialog is open or closing, and names the document.
 */
export function Question(props: { heading: string; children?: JSX.Element }) {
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
      <h1
        ref={heading}
        tabindex="-1"
        aria-describedby="setup-step"
        class="font-display text-text text-ui-xl leading-ui-tight self-start font-light"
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

/** The page's buttons, and what is wrong with the last press beneath them. */
export function Foot(props: { error: string | null; note?: JSX.Element; children: JSX.Element }) {
  return (
    <div class="flex flex-col gap-3">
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

/** The button that sends a page. While its save runs it says so and keeps focus. */
export function GoOn(props: { busy: boolean; label: string; busyLabel?: string }) {
  return (
    <Button type="submit" variant="primary" aria-busy={props.busy ? "true" : undefined}>
      {props.busy ? (props.busyLabel ?? "Saving…") : props.label}
    </Button>
  );
}

/** The quieter answer beside it. */
export function Skip(props: { busy: boolean; onPress: () => void; children: JSX.Element }) {
  return (
    <Button
      variant="subtle"
      type="button"
      aria-busy={props.busy ? "true" : undefined}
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
  const run = async (button: string, work: () => Promise<Refused | null>): Promise<void> => {
    if (running) return;
    running = true;
    setBusy(button);
    setError(null);
    let failed: Refused | null;
    try {
      failed = await work();
    } finally {
      running = false;
      setBusy(null);
    }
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
        <Show when={props.session.unread()} fallback={<Loading label="Loading your answers…" />}>
          <Notice
            tone="danger"
            alert
            action={
              <Button
                variant="outline"
                size="sm"
                class="mt-3"
                onClick={() => void props.session.readProfile()}
              >
                Try again
              </Button>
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
